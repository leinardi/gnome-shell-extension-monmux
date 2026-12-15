# monmux JSON goldens

Copies of monmux's golden `--json` documents, byte for byte: what monmux 1.0 prints for one
command line against one fake system. They pin the JSON contract version 1 that this extension
reads, and `tests/golden.test.js` drives the client and the model over every one of them.

Copied from [`tests/testdata/json/`](https://github.com/leinardi/monmux/tree/rust/tests/testdata/json)
in monmux at commit `740455caac3b2477a66f0f9088ac94e00a7176a7` (branch `rust`, the 1.0 port). The
README there names the command line and the exit code of each file; `tests/golden.test.js` copies
that table, and fails when a file here has no row or a row has no file.

No document here was produced by running monmux on this machine: monmux renders them in its own
test suite from a fake backend, with fixed build stamps (`1.2.3`, commit `0123456789ab`). The
serials are monmux's synthetic ones (`16909060`, `TESTSERIAL01`) and the UUID is the synthetic
`00000000-0000-4000-8000-000000000001`. `version.json` carries the placeholder target `ARCH-OS`.

Do not edit these files: a document that differs from monmux's is a test of a contract monmux does
not have. To refresh them, after monmux changes a golden on purpose:

```sh
rm tests/fixtures/golden/*.json
git -C ../monmux fetch origin
git -C ../monmux archive origin/rust tests/testdata/json \
    | tar -x --strip-components=3 -C tests/fixtures/golden --exclude README.md
```

Then update the commit above, the table in `tests/golden.test.js` from monmux's README, and
`make ext-test`. The fake `tests/bin/monmux` answers `switch --json` and `version --json` from
these files too, so the nested Shell sees the same documents.
