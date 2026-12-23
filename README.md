# A sample reliability review of a fictional order and payment app

**What you get from my payments and Postgres review, shown on a made-up shop.**

![One order, charged twice: after a dropped connection the original code makes two orders and two charges. The fixed code makes one of each.](docs/demo.gif)

*Real output from finding F1, trimmed and slowed down. Drawings and captions added.*

**[Read the report](REPORT.md)** · [About the review](https://shadowvivo.com/reliability-review/)

- **Nine faults found.** Eight get the money wrong, one makes other customers wait.
- **Each one shown happening** on a real PostgreSQL database, with a stand-in payment provider.
- **Each one run again on a fixed copy.** The copy is extra: a review does not include fixes.

> The company, people and data are invented, and the app is broken on purpose. Do not deploy it.

## Try it

```sh
git clone https://github.com/joshuavivo/reliability-review-sample.git
cd reliability-review-sample
./run.sh
```

Needs Node.js 22.18+, npm and the PostgreSQL 16 programs. The first run downloads packages. It starts its own temporary database and stops it afterwards.

## More detail

Click a line to open it.

<details>
<summary><a name="background"></a><b>Background</b></summary>

**The app, company, people and data here are invented.** No real client's code or data was used. The MIT licence in `LICENSE` covers the code. The text of `REPORT.md` is copyright Joshua Vivo and is not licensed for reuse as a template; you may share it unmodified.

This is a sample of the written report from the Postgres and payments reliability review described at https://shadowvivo.com/reliability-review/, done on a made-up order-and-wallet service (Quillmere Goods, fictional). The service has nine defects on its money paths, and each can be reproduced on demand against a real PostgreSQL.

**The app is deliberately defective: do not deploy it.** It also has no authentication or access control, on purpose: any caller can name any customer. That is security scope, which the review this is a sample of does not cover. The defects in `app/` were planted for the sample; please do not report them as vulnerabilities. `fixed/` shows that each fix plan works on this sample and nothing more: it has no timeouts and no sweep for stuck rows, and it is not production code either.

</details>

<details>
<summary><a name="look-at-first"></a><b>Look at first</b></summary>

1. `REPORT.md`, "What could happen to the money" at the top (two minutes).
2. Run the first finding and watch the double charge (below).
3. The F1 section of `REPORT.md`, then the rest as you like.

</details>

<details>
<summary><a name="run-everything"></a><b>Run everything</b></summary>

```
./run.sh
```
It prints one line per finding. Every finding reads `DEFECT REPRODUCED` on `app/` and `OK` on `fixed/`; the nine extra checks read `OK` on `fixed/` and `DEFECT REPRODUCED` on the earlier versions of the fix in `repro/`.

What it needs:
- Node.js 22.18 or later. Run here on v22.23.1 and v26.3.0.
- PostgreSQL 16 binaries (`initdb`, `pg_ctl`, `psql`) on your PATH, or set `PGBIN` to their folder.
- npm. The first run installs `pg` and `pg-fault-proxy` with `npm ci`.

What it does: starts its own throwaway PostgreSQL on port 55455 in a temp folder, runs the scripts, and stops that server. It refuses to start if something is already listening on 55455, and it points every script at that port even if `PGPORT` is set in your shell. Set `SAMPLE_PG_DIR` to choose where its data folder goes.

Your run writes its outputs to `run-output/` (ignored by git). The saved outputs shown in `REPORT.md` are in `repro/out/` and `fixed/out/`. F3 depends on timing, so its counts differ from run to run (more than one credit on `app/` every time, exactly one on `fixed/`), and the F9 timings differ by a few milliseconds.

Just the double charge, with your own PostgreSQL on port 55455 (`PGPORT` to change): `TARGET=app node repro/f1-lost-commit-double-charge.ts`, and `TARGET=fixed` for the fixed version. Run this way, a script drops and creates databases named `r_...` on that server.

</details>

<details>
<summary><a name="folders"></a><b>Folders</b></summary>

- `app/` the service as reviewed (TypeScript run directly by Node, `pg`, 276 lines including the SQL schema).
- `repro/` one script per finding, `lib.ts` (stand-in payment provider and harness), `out/` saved outputs. Also `x1` to `x9`: extra checks on the fixed code, and `fix-v1/` to `fix-v7/`: earlier versions of the fix they were written against.
- `fixed/` an appendix, NOT part of the deliverable (a review does not include fixes): a working fix for each finding so a reader can check the findings are real. See `fixed/README.md`.
- `REPORT.md` the sample report.

</details>

## Credit

Architected and directed by [Joshua Vivo](https://github.com/joshuavivo) ([Shadow Vivo LLC](https://shadowvivo.com)), built with AI assistance (Claude). The design and the judgment are mine.

## License

The MIT licence in `LICENSE` covers the code. The text of `REPORT.md` is copyright Joshua Vivo and is not licensed for reuse as a template; you may share it unmodified. Do not reuse it as your own report.
