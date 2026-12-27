# Oracle of Trust

A configurable gateway that checks signed evidence from external data providers and issues short-lived attestations for EVM smart contracts. The included factoring demo shows how a supplier can receive an advance once four business conditions are met, and how the buyer's repayment is split later.

**Local prototype.** The providers are simulated, the token is a test asset, and the blockchain is Anvil. The project does not connect to any bank or the digital ruble platform. The operator panel and demo messages are in English. Existing installations retain previously saved display names.

![Operator panel showing two providers, four verified facts and the financed deal](docs/assets/operator-panel.png)

*Deal #742 after `demo`, before repayment. The supplier has received the advance; the buyer still owes the claim amount.*

## Why an oracle?

A contract can check its token balance, but it cannot tell from that balance whether a buyer accepted a delivery. A provider can sign a statement about the delivery, but even a genuine statement can refer to the wrong invoice or contain a refusal.

The gateway separates three questions: **Who supplied the evidence? Does it satisfy the deal terms? Did the contract actually pay?** Developers can inspect each decision through the API and compare it with the transaction on the local chain.

The Bank of Russia's [*Concept for a Commercial Smart Contract Platform*](https://www.cbr.ru/Content/Document/File/193705/commercial_smart_contract_platform.pdf) (2026, translated title, pp. 11–12 and 15) describes trusted external data providers and emphasizes data provenance, timeliness, integrity and change records. It also discusses comparing independent sources to reduce operational risk. This prototype checks different facts from two simulated providers; it does **not** corroborate the same fact across independent providers. [Design context and trust assumptions](docs/architecture.md#external-data-and-trust).

## Run the factoring demo

Use Docker with the Compose v2 plugin supporting `--wait`, a POSIX shell and `curl`. Run from the repository root. The first build needs access to the container registries, Python packages and the Solidity compiler. No external account, dataset or wallet is required.

Use a trusted local machine and synthetic data only. Keep the operator API on loopback. The following commands use an isolated Compose project name; keep the exports in effect for the whole session.

```sh
export COMPOSE_PROJECT_NAME=oracle-demo GATEWAY_BIND=127.0.0.1 GATEWAY_PORT=1821 SEED_DEMO=1
docker compose up --build -d --wait
curl -fsS http://127.0.0.1:1821/health
```

Expect `{"status":"ok"}` from the API process. Open the [operator panel](http://127.0.0.1:1821/) or read the [dashboard snapshot](http://127.0.0.1:1821/dashboard). On fresh volumes, the factor has already reserved the advance. The supplier has not been paid.

```sh
docker compose run --rm demo
curl -fsS http://127.0.0.1:1821/dashboard
docker compose run --rm settle-demo
curl -fsS http://127.0.0.1:1821/dashboard
```

| Stage | Dashboard `status` | Movement in whole test tokens |
| --- | --- | --- |
| Initial deployment | `RESERVED` | Factor deposits 9,000,000 into the contract. |
| `demo` | `FINANCED` | Contract releases 9,000,000 to the supplier. |
| `settle-demo` | `SETTLED` | Buyer pays 10,000,000. Factor receives 9,200,000 and supplier receives 800,000. |

The supplier receives 9,800,000 in total. The factor recovers the advance plus a fixed 200,000 commission. The contracts use integer amounts with six decimal places. These are [example terms](scripts/deploy.py), not a pricing model or a return estimate.

Repeat either completed step to check that the scripts do not pay twice. Run `docker compose down` to stop the stack. Named volumes retain state, including demo keys. To start over, use a **new** `COMPOSE_PROJECT_NAME` after stopping the previous stack. If startup fails, inspect `docker compose ps -a` and `docker compose logs bootstrap deploy gateway` locally.

Keep the database, chain, runtime files and keys together. Replacing only the provider keys while keeping the old catalog can cause all four signatures to be rejected. Check the registered signer addresses before retrying.

## Deal lifecycle

```mermaid
stateDiagram-v2
    [*] --> ACTIVE: Factor creates deal
    ACTIVE --> RESERVED: Factor deposits advance
    RESERVED --> FINANCED: Valid authorization releases advance
    FINANCED --> SETTLED: Buyer pays full claim
```

The setup script performs the first two transitions. The operator panel shows the deal state separately from the evidence checks.

## From evidence to payment

![The gateway verifies external evidence and returns an attestation. Separate scripts submit financing and repayment transactions.](docs/assets/architecture.svg)

The gateway does not send the payment transaction. `READY` means the gateway can return an authorization, not that any money moved. The financing script submits it; the contract checks it against the reserved deal. Repayment requires the buyer, not another oracle decision.

| Required fact | Simulated provider | Examples of checked terms |
| --- | --- | --- |
| `DELIVERY_ACCEPTED` | Electronic document exchange | Buyer authorization, signed acceptance, parties and claim amount |
| `BUYER_NOTIFIED` | Electronic document exchange | Buyer, factor and receipt of notice |
| `CLAIM_ASSIGNED` | Factoring service | Claim ID, amount and parties |
| `FINANCING_APPROVED` | Factoring service | Unconditional approval, advance, commission and due date |

The [rules](config/rules.json) require all four values to be `true`. A missing reply and a signed negative reply have different outcomes. See [architecture and failure semantics](docs/architecture.md) for request locking, signature reuse, settlement invariants and integration boundaries.

## Inspect an evaluation without paying

Optionally run this **before** `demo` on a fresh deployment. This example also requires Python 3 on the host. Evaluation records evidence and can issue a signature, but does not submit a transaction. Keep signed responses private.

```sh
base=http://127.0.0.1:1821
id=$(curl -fsS "$base/dashboard" | python3 -c 'import json,sys; print(json.load(sys.stdin)["dealId"])')
curl -fsS -X POST "$base/requests/$id/evaluate" | python3 -c 'import json,sys; print(json.load(sys.stdin)["status"])'
curl -fsS "$base/requests/$id/evidence" | python3 -c 'import json,sys; print([(x["fact_type"], x["accepted"]) for x in json.load(sys.stdin)])'
```

With the default providers, expect `READY` and four accepted evidence records on the first evaluation. After financing, the contract no longer satisfies the `RESERVED` precondition. Use `GET /dashboard` to inspect `execution.status` instead of requesting a new signature.

## Run the tests

[GitHub Actions](.github/workflows/tests.yml) runs the JavaScript, Solidity and Python suites on pushes and pull requests, including the live contract test against local Anvil and PostgreSQL services.

With the stack built, run the following from the same shell. The last command requires Node.js on the host (tested with Node.js 24).

```sh
docker compose run --rm backend-tests
docker compose run --rm integration-tests
docker compose run --rm forge-tests
node --test frontend/tests/monitor.test.cjs
```

- **Python:** schema and signature checks, unavailable providers, concurrent evaluations, migrations, audit queries and dashboard behavior. The general suite skips the live contract test without an integration RPC URL.
- **Integration:** deploys two observation consumers to Anvil, checks that each accepts its own attestation, and checks rejection of cross-contract use and replay.
- **Foundry:** contract permissions, time bounds, nonce use, reserve accounting, transfer rollback and fuzz tests for fact flags and commission allocation.
- **JavaScript:** retention of expanded monitor details and scroll position across refreshes, and isolation between deals.

The end-to-end demo and test suites exercise specific cases. They are not a security audit, formal proof, load test or validation against live financial systems.

## Project guide

| Path | Responsibility |
| --- | --- |
| [backend/oracle](backend/oracle/) | Python 3.12, FastAPI, Pydantic, JSON Schema, HTTPX, psycopg, Web3.py and eth-account |
| [config](config/) | Seed provider definitions, business requirements and typed signing profile |
| [contracts](contracts/) | Solidity 0.8.28 contracts and Foundry tests |
| [frontend](frontend/) | Static HTML, CSS and JavaScript served by the gateway |
| [scripts](scripts/) | Key bootstrap, deployment and participant transactions |
| [docker-compose.yml](docker-compose.yml) | Local services, persistent volumes and test jobs |

## Attribution and licensing

See [references](docs/architecture.md#references) for the Bank of Russia concept paper and signing standards. Solidity files carry their own SPDX notices. No repository-wide license is included.
