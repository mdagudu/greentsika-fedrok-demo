# Greentsika on Fedrok: anchoring demo

A small working demo of the 30-day pilot: Greentsika uploads its existing waste
spreadsheet, the dataset's fingerprint is anchored, and Greentsika gets a branded
traceability report with a QR code that opens a public verification page.

Today it runs on a **simulated ledger**. When Fedrok's Hyperledger Besu network is
live, you deploy one contract and change `ANCHOR_MODE=mock` to `ANCHOR_MODE=besu`.
Nothing else changes: the hashing, the report and the verification page stay the same.

## What is in this folder

| Path | What it is |
|---|---|
| `web/index.html` | The whole demo page (upload, validation, anchoring, report, verify, ledger). Built from `src/`. |
| `src/core.js` | Field mapping, validation, SHA-256 and Merkle root. Shared by the page and the Node service, so both produce the same fingerprint. |
| `src/app.html`, `src/build.py`, `src/qrcode.js` | Page source, the build step that inlines core, QR library and sample data, and the MIT-licensed QR generator. |
| `contracts/FedrokAnchor.sol` | The anchor contract for Besu (any EVM chain). |
| `adapter/` | Node service: serves the page, exposes a small API and anchors through either the mock ledger or Besu. |
| `sample-data/` | Invented Greentsika-style records for November and December 2026 (CSV and Excel), and a copy of November with one weight changed for the tamper check. |

## How a dataset is anchored

1. **Map columns.** French or English headers are recognised automatically
   (`id_collecte`, `date_heure`, `type_dechet`, `poids_kg`, `code_client`, `quartier`,
   `site_destination`, ...). The mapping is saved in the browser for next month.
2. **Validate.** Rows missing a required field, with a bad weight or date, or with a
   duplicate batch ID are listed and left out. The sample November file has two such rows.
3. **Hash.** Each accepted row is put in a fixed field order and hashed:
   `leaf = sha256(0x00 || row)`. Leaves are sorted by batch ID and combined pairwise:
   `node = sha256(0x01 || left || right)` (an odd node is carried up). The top is the
   **Merkle root**, the dataset's fingerprint.
4. **Anchor.** Only the reference (e.g. `FDK-GTS-2026-11-001`), the root, the row
   count and the period go on-chain. Customer names, collector IDs and vehicle IDs are
   hashed but never leave Greentsika's file.
5. **Report and verify.** The report shows public totals and a QR code to
   `<public URL>#verify-fdk-gts-2026-11-001`. The verify page shows the anchored record
   and lets anyone drop the original spreadsheet to confirm it matches. A changed value
   shows "does not match" and names the changed record.

The leaf hashes and public totals are kept off-chain (in the service's `data/records/`,
or the demo's shared store) so the verify page can name which record changed.

## Run it yourself (mock ledger)

Needs Node 18 or later.

```bash
cd adapter
npm install
cp .env.example .env          # ANCHOR_MODE=mock is the default
npm start                     # http://localhost:8080
```

Open the address, click **Use sample: November 2026**, then **Anchor on Fedrok**,
then **Create report**. `npm test` runs an end-to-end check of both adapters against a
throwaway local EVM.

To anchor from the command line instead of the page:

```bash
node scripts/anchor-file.js ../sample-data/greentsika_collectes_2026-12.csv
```

## The GitHub Pages site (`docs/`)

`docs/` is a static build of the page for GitHub Pages
(`python3 src/build.py --static https://mdagudu.github.io/greentsika-fedrok-demo/`).
GitHub Pages cannot run the Node service, so the site reads a **published ledger**:
one JSON file per anchored dataset in `docs/ledger/`, plus `docs/ledger/index.json`.
The QR codes on reports point to `.../#verify-<reference>` on this site.

To publish a new month for customers to verify:

```bash
cd adapter
node scripts/anchor-file.js ../sample-data/greentsika_collectes_2026-12.csv GTS --ledger-dir ../docs/ledger
git add ../docs/ledger && git commit -m "Anchor December 2026" && git push
```

Anchoring from the website itself also works, but the record stays in that browser
until it is published. To publish it using only the GitHub website:

1. On the report screen, click **Download ledger file**. You get a file such as `FDK-GTS-2026-11-002.json`.
2. Open https://github.com/mdagudu/greentsika-fedrok-demo/tree/main/docs/ledger
3. Click **Add file**, then **Upload files**, drag the file in, and click **Commit changes**.
4. Wait about a minute for Pages to update. The QR code on the report then verifies on any phone.
Once Fedrok runs the Node service against Besu, that service replaces the static ledger.

## Switch to Fedrok's Besu network

1. **Compile** the contract (uses solc 0.8.26, EVM target `london`; set
   `EVM_VERSION=shanghai` or later if your Besu genesis enables it):
   ```bash
   npm run compile
   ```
2. **Fill in `.env`:**
   ```
   ANCHOR_MODE=besu
   BESU_RPC_URL=https://rpc.fedrok.example      # your Besu node's JSON-RPC (HTTP) endpoint
   BESU_CHAIN_ID=<chainId from the genesis file>
   ANCHOR_PRIVATE_KEY=0x...                     # the anchoring account; keep it server-side
   BESU_GAS_PRICE=0                             # for a free-gas permissioned network; omit otherwise
   ```
   The node needs the `ETH`, `NET` and `WEB3` RPC APIs enabled
   (`--rpc-http-api=ETH,NET,WEB3`). If the network uses account or node permissioning,
   add the anchoring account to the allowlist first.
3. **Deploy** and copy the printed address into `ANCHOR_CONTRACT`:
   ```bash
   npm run deploy
   ```
4. **Restart** with `npm start`. Anchors now go to Besu: the service sends
   `anchor(ref, root, rowCount, period)` and the verify page reads `getAnchor(ref)` back
   from the chain. Set `EXPLORER_TX_URL` if Fedrok has a block explorer.
5. **Go public.** Set `PUBLIC_URL` to the address customers will reach (the QR codes
   use it) and `API_TOKEN` so only Fedrok operators can anchor. Verification stays open
   to anyone.

The contract is write-once per reference: a correction gets a new reference, so an
anchored record can never be overwritten. The owner can add more submitter accounts
with `setSubmitter(address, true)`.

### API

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/info` | Mode, network, chain ID and contract |
| `GET` | `/api/next-ref?period=2026-11&org=GTS` | Next free reference |
| `POST` | `/api/anchors` | Anchor `{period, root, rowCount, leaves, summary}`; the service checks the root against the leaves first |
| `GET` | `/api/anchors` | Anchored datasets, newest first |
| `GET` | `/api/anchors/FDK-GTS-2026-11-001` | On-chain record plus off-chain leaves and public totals |

## Onboarding another company (FEDROK AFRICA100)

Each company needs only a short org code (used in references, e.g. `FDK-ABC-...`),
its column mapping and its logo. The page, hashing, contract and verification page are
reused unchanged.

## What anchoring proves

That the records have not changed since they were anchored. It does not certify that
waste was physically collected or disposed of; every report carries this disclaimer.
