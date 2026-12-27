# How an observation becomes a payment authorization

[Back to the demo](../README.md) · [API routes](../backend/oracle/app.py) · [Factoring contract](../contracts/src/Factoring.sol)

The system has three separate records of what happened. PostgreSQL holds the provider replies and gateway decisions. A signed message carries a decision to a particular contract. The chain records whether that contract acted on it. None of these records substitutes for the other two.

## External data and trust

The Bank of Russia concept paper distinguishes government information systems, commercial information systems and open information sources. These are categories of **providers**, not protocols. An HTTP response alone does not establish which organization controls a signing key or whether a statement is accurate.

The demo models commercial information systems: an electronic document exchange and a factoring provider. They have separate signing keys but share one [mock service](../backend/oracle/mocks.py) and one generated document. The factoring case is a project example, not a workflow specified by the paper.

| Concern in the concept paper | Mechanism in this repository | What remains outside the model |
| --- | --- | --- |
| Provenance and integrity | Registered signer, allowed fact types and a signature over the normalized evidence | Provider accreditation, secure onboarding and truth of the statement |
| Timeliness | Observation and expiry times, bounded authorization lifetime | Clock synchronization across real organizations |
| Change control | Configuration history, provider response records and evaluation results | Independent, tamper-evident audit and retention policy |
| Source diversification | Rules identify permitted sources for each fact | No quorum, discrepancy resolution or independent corroboration |

Use the stack only in a trusted development environment. The operator controls the catalog, RPC endpoints and installed extensions. Non-mock provider access requires an approval flag, reference and purpose in the configured policy. This is not user authentication or evidence of legal consent. Extensions run as trusted Python code. Treat stored replies, signatures, key volumes and database backups as sensitive.

## Configuration and startup

[Compose](../docker-compose.yml) runs [bootstrap](../scripts/bootstrap.py) to generate missing credentials and publish signer addresses. Once PostgreSQL and Anvil are healthy, [deployment](../scripts/deploy.py) initializes storage and, by default, creates or reuses the demo. A fresh deployment mints test balances, creates a deal and reserves the advance. The mock service starts after deployment; the gateway waits for the mock service to become healthy.

The gateway [loads the catalog](../backend/oracle/app.py) at startup. The JSON files are seeds, not a live configuration store. Existing operator edits can survive restarts. The [router](../backend/oracle/router.py) composes four objects:

| Object | Defines | API collection |
| --- | --- | --- |
| Source | Adapter, proof verifier, signer, value schemas and allowed facts | `/sources` |
| Process | Request context schema and business conditions | `/processes` |
| Workflow | Process reference, network, contract ABI and address, read assertions and signing profile | `/workflows` |
| Request | Immutable context for one workflow | `/requests` |

The collections support `GET` and `POST`. Sources, processes and workflows also support `PUT` by ID. Registering the same request ID and context again returns the stored data; changing the context under that ID is rejected. The API accepts `requestId` and `workflowId` as aliases for the internal `dealId` and `dealType`. An ID is `0x` followed by 64 hexadecimal digits.

A process can serve multiple contracts. Changing a shared rule therefore affects future evaluations for each linked integration. The [process tests](../backend/tests/test_processes.py) exercise compatible and incompatible edits. [Factoring profile construction](../backend/oracle/examples.py) shows how the ABI, [business rules](../config/rules.json) and [signing schema](../config/attestations.json) fit together.

| Setting | Effect |
| --- | --- |
| `GATEWAY_BIND`, `GATEWAY_PORT` | Host publishing address and port. Set the address to `127.0.0.1` explicitly. |
| `SEED_DEMO=0` | Skip demo deployment and catalog seeding. Does not erase existing data. The payment scripts require `1`. |
| `EDO_ADAPTER=alternate` | Select the alternate document exchange adapter for the `edo` registration. |
| `NETWORKS_CONFIG` | Path inside the gateway to a JSON map of network names to `rpcUrl` and `chainId`. The default network is `local`, chain ID 31337. |
| `ORACLE_EXTENSIONS` | Trusted importable modules that register adapter factories and proof verifiers. Setting a name does not install code. |

For an integration, inspect `GET /capabilities` first. The built-in [adapters](../backend/oracle/adapters.py) handle mock envelopes, configurable HTTP requests and signed files. Transport mapping and [proof verification](../backend/oracle/proofs.py) are separate. A new envelope need not change business rules. A new consumer must still implement the matching signature and replay checks. See the [two-consumer integration test](../backend/tests/test_contract_consumers.py) for a non-financial example.

## Evaluation and failure semantics

`POST /requests/{id}/evaluate` and the demo alias `POST /deals/{id}/evaluate` run the same handler. The diagram shows a successful cache miss. The database transaction covers evaluation, not the subsequent blockchain transaction.

```mermaid
sequenceDiagram
    participant C as Caller
    participant G as Gateway
    participant D as PostgreSQL
    participant P as Providers
    participant F as Factoring
    C->>G: Evaluate request ID
    G->>D: Lock request and load context
    G->>F: Read deal and check reservation
    G->>D: Look for a reusable signature
    loop Each required fact
        G->>P: Request one signed observation
        P-->>G: Provider envelope
        G->>G: Validate evidence and apply rule
        G->>D: Record evidence ID and audit details
    end
    G->>F: Recheck deal before signing
    G->>D: Allocate nonce
    G->>G: Sign typed payload
    G->>D: Store signature and decision, commit
    G-->>C: READY with attestation
    C->>F: Submit execute separately
```

1. **Check the consumer.** [ContractClient](../backend/oracle/chain.py) checks the network, deployed code and, when configured, the contract's signer getter. The factoring profile compares parties, token, amounts, commission, due date, document hash and `RESERVED` status against the deal getter.
2. **Select a source.** [Gateway](../backend/oracle/service.py) takes the first enabled source in each rule. It awaits each fetch in turn; an error does not trigger a retry against the next source. For a cache miss, provider wait times therefore add up.
3. **Validate the statement.** The [validator](../backend/oracle/validation.py) checks schema version, source authority, request ID, time window, proof, document hash, subject reference and value schema. The document check compares references; it does not inspect the original invoice. The mock verifier uses EIP-191 over sorted, compact JSON, not the full HTTP envelope.
4. **Evaluate the business condition.** The [rules engine](../backend/oracle/rules.py) compares values and signed attributes with constants or request fields. Equality is type-sensitive: `true` is not the integer `1`. An authentic `false` can pass validation but fail the business rule. The audit's `accepted` flag alone is not an approval.
5. **Authorize only after a second state check.** The [attestor](../backend/oracle/attestations.py) maps context, facts and runtime values to the configured EIP-712 fields. The response includes `payload`, `signature`, a combined `attestation` and `typedData`. A change after the last read is still possible; the contract enforces its own execution conditions.

| Decision | Example | Next action |
| --- | --- | --- |
| `WAITING` | No enabled source, unavailable observation or provider timeout | Check availability and request a new evaluation when appropriate. |
| `REJECTED` | Invalid evidence, duplicate evidence ID, explicit refusal or failed deal assertion | Inspect the reasons and the specific failed check. |
| `READY` | All conditions met or a matching live signature reused | Submit the authorization before expiry if execution is intended. |

A failed condition takes precedence over missing facts. These decisions are distinct from HTTP errors: for example, a malformed request ID returns 422. RPC failures during profile construction can surface as HTTP errors, while caught connectivity failures during deal validation produce `WAITING`.

### Concurrency and replay

[Store.transaction](../backend/oracle/store.py) uses a PostgreSQL transaction-scoped advisory lock keyed by a hash of the request ID. Evaluations sharing a database serialize for that ID. The main evaluation runs in a worker thread, but the router also performs a synchronous preliminary lookup. The lock and database connection remain occupied during provider calls. This simplifies concurrent issuance at the cost of contention when a provider stalls.

Three mechanisms address different kinds of repetition:

- **Evidence:** `evidence_seen` has a composite primary key on source and evidence ID. A valid observation can be recorded even if another fact prevents issuance. A later evaluation may therefore need fresh evidence IDs.
- **Authorization:** the latest signed row can be reused if unexpired, the authority checks pass and a binding hash still matches the request, rules, source definitions, signing profile and contract context. Reuse does not poll providers again. A configuration change can prevent reuse but does not revoke a signature already held by a caller.
- **Execution:** the contract records spent nonces and changes the deal state. The database sequence allocates nonces; it does not prove that a transaction succeeded. There is no atomic commit across PostgreSQL and the EVM.

For the seeded profile, expiry is the earlier of issuance plus 120 seconds and the earliest evidence expiry. Mock evidence lasts 300 seconds from observation. The contract checks `issuedAt <= block.timestamp < expiresAt`. The domain includes the protocol name from the [signing profile](../config/attestations.json), version `2`, chain ID and verifying contract address. The protocol name must match the deployed contract regardless of the application title. The domain version is separate from the deployment's contract version.

## Settlement and reconciliation

```mermaid
stateDiagram-v2
    [*] --> ACTIVE: Factor creates deal
    ACTIVE --> RESERVED: Factor deposits advance
    RESERVED --> FINANCED: Valid authorization releases advance
    FINANCED --> SETTLED: Buyer pays full claim
```

In [Factoring.sol](../contracts/src/Factoring.sol), the factor creates and reserves the deal. Any submitter can relay a valid authorization; the amount and recipient come from contract storage, not the caller. The contract tracks total reserves per token and checks the balance before release. A failed transfer reverts the transaction, including state and nonce changes.

Let $C$ be the claim, $A$ the advance and $F$ the fixed commission, all in token base units. Creation requires $0 < A \le C$ and $0 \le F \le C-A$. On full repayment:

- The factor receives $A+F$.
- The supplier receives $C-A-F$ in addition to the earlier advance.
- The two repayment transfers sum to $C$. The contract checks that its final token balance equals its balance before repayment, preserving other reserves.

The due date must be in the future at creation. It does not schedule collection or change the commission. The example has no partial payments, default recovery or cancellation path. The balance checks assume the transfer behavior of the [test token](../contracts/src/MockRuble.sol).

For troubleshooting, compare these read paths:

| Endpoint | What it establishes |
| --- | --- |
| `GET /health` | The API process responds, not that every dependency is healthy. |
| `GET /requests/{id}/evidence` | Chronological evidence attempts, including failed checks. |
| `GET /responses?limit=20` | Stored replies, transport details and validation outcomes. Filter by `sourceId`, `requestId` or `factType`; `before` is an exclusive audit ID cursor. |
| `GET /dashboard` | Demo deal state, source probes and financing execution details. |

The [execution check](../backend/oracle/execution.py) looks for a single matching financing event, checks the receipt, transaction and block, decodes `execute`, and recovers the signer using the block timestamp for the validity check. An expired signature can still describe a valid historical payment. `UNVERIFIED` means the gateway could not establish that history, not that payment failed. `CONFIRMED` refers to financing, not a separate proof of repayment or chain finality. The log query starts at block zero and relies on the configured RPC node.

## References

- Bank of Russia. (2026). [*Concept for a Commercial Smart Contract Platform*](https://www.cbr.ru/Content/Document/File/193705/commercial_smart_contract_platform.pdf) (in Russian; title translated). See section 3, pp. 11–12 (trusted external data providers); section 4, p. 15 (data integrity and source diversification); and section 5, p. 17 (conditional payments in corporate treasury). [Publication announcement, 18 June 2026](https://www.cbr.ru/press/event/?id=32630).
- [ERC-191: Signed Data Standard](https://eips.ethereum.org/EIPS/eip-191) and [EIP-712: Typed structured data hashing and signing](https://eips.ethereum.org/EIPS/eip-712).
- [PostgreSQL 16 advisory locks](https://www.postgresql.org/docs/16/explicit-locking.html#ADVISORY-LOCKS) and [JSON Schema Draft 2020-12](https://json-schema.org/draft/2020-12).
