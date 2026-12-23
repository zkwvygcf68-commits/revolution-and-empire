#!/usr/bin/env bash
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

archive_dir="$(mktemp -d)"
trap 'rm -r -- "$archive_dir"' EXIT

while read -r phase commit; do
  archive="$archive_dir/phase-$phase.html"
  git show "$commit:index.html" > "$archive"
  export "PHASE${phase}_ARTIFACT=$archive"
done <<'ARCHIVES'
10 10d3c3a
11 50b52a8
12 0c129f1
13 b4bffdd
14 9b418ae
15 2ff3d71
16 ef03875
17 35a2a02
18 1c6c304
19 a8d00cd
20 e94db27
21 97c4436
22 fd0c16e
23 a66d71a
24 525aecf
25 4bb475d
26 c77e5b9
27 6f8a20f
28 1c3cd30
29 0854686
30 3c7fff1
31 65cce25
32 501ef55
33 abb4bc6
34 1c17d5a
35 d86d0bb
36 0fd1f85
37 0e7b3256d3ac4447087fbf21d936223f549065bf
38 5da1c2f72b1c2e3fa0810fd7b59b968ebef29792
39 f10c8e648b0ce1bedeedca109bcbc4e52f92942c
ARCHIVES

npm test
