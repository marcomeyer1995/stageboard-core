# 12 – Project status: where it lives

Until 2026-12 this file was a hand-written snapshot of every capability with its maturity and use cases (base 2026-09-19, last extended 2026-10-08). It went stale with every merge and contradicted the code in several places, so it was retired (#788). The last version is in git history: [`docs/12_Projektstatus_und_Use_Cases.md` at 38924f56](https://github.com/marcomeyer1995/stageboard-core/blob/38924f560b1b4087c2b78baeef51b1b20b6f5f71/docs/12_Projektstatus_und_Use_Cases.md). Older references to "docs/12" (a risk number, a "planned" entry) point there.

The status lives where it is kept up to date:

| Question | Where |
|---|---|
| What is StageBoard? | [README](../README.md), [docs/00](00_System_Vision_und_Architektur.md) |
| What does the app consist of, what runs where? | [docs/35](35_Software_Uebersicht.md) (software map), [docs/34](34_Host_Architektur_Uebersicht.md) (host) |
| What is being built, what is open? | the tracking issues below, and the [open issues](https://github.com/marcomeyer1995/stageboard-core/issues) |
| How is a gig used end to end? | [docs/08](08_Use_Cases.md) |
| How does one area work? | the concept doc of that area, listed in [CLAUDE.md](../CLAUDE.md#further-docs) |
| What has been seen on a device? | [docs/37](37_Testplan_Baseline.md), [docs/38](38_Test_Concept.md) |

## Tracking issues

| Area | Issue | Concept |
|---|---|---|
| Host operating tiers (solo, band host, dedicated Host) | [#777](https://github.com/marcomeyer1995/stageboard-core/issues/777) | docs/25 |
| Add-ons (rebuilding the built-in extensions) | [#755](https://github.com/marcomeyer1995/stageboard-core/issues/755) | docs/32 |
| Audio engine in stages | [#773](https://github.com/marcomeyer1995/stageboard-core/issues/773) | docs/30 §8h |
| Stage map | [#737](https://github.com/marcomeyer1995/stageboard-core/issues/737) | docs/31 |
| Timing classes, latency compensation, calibration | [#491](https://github.com/marcomeyer1995/stageboard-core/issues/491) | docs/21 |
| Stems | [#482](https://github.com/marcomeyer1995/stageboard-core/issues/482) | docs/22 |
| Distribution and remote access | [#886](https://github.com/marcomeyer1995/stageboard-core/issues/886) | docs/33 |

When code, tracker and a doc disagree, code and tracker win.
