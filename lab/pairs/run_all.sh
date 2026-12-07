#!/bin/sh
# Rebuild the anchor corpus and the request batches from scratch.
# Usage: corpus/tools/run_all.sh <H> <work dir outside corpus/>
# The work dir receives the candidate files, which hold held-out texts too; keep it out of corpus/.
set -e
H="$1"; W="$2"
T="$H/corpus/tools"; R="$H/corpus/raw"
mkdir -p "$W"
sh "$T/download.sh" "$R"
python3 -I "$T/extract_medium.py" "$R/medium-articles/medium_articles.csv" "$W/medium.jsonl"
uv run -q --no-project --with pyarrow python -I "$T/extract_fineweb.py" "$W/fineweb.jsonl" "$R/fineweb-2021-43/000_00000.parquet"
uv run -q --no-project --with pyarrow python -I "$T/extract_so.py" "$W/so.jsonl" \
  "$R/stackoverflow-posts/stackoverflow-posts-00020-of-00058.parquet" "$R/stackoverflow-posts/stackoverflow-posts-00045-of-00058.parquet"
uv run -q --no-project --with pyarrow python -I "$T/extract_docs.py" "$W/docs.jsonl" \
  "$R/github-code/train-00000-of-01126.parquet" "$R/github-code/train-00001-of-01126.parquet" "$R/github-code/train-00002-of-01126.parquet"
# Stack Exchange: unpack Posts.xml of each site into the work dir, convert, delete
set --
for f in "$R"/stackexchange-20221005/*.7z; do
  s=$(basename "$f" .stackexchange.com.7z)
  mkdir -p "$W/se-xml/$s" && bsdtar -xf "$f" -C "$W/se-xml/$s" Posts.xml
  set -- "$@" "$s:$W/se-xml/$s/Posts.xml"
done
uv run -q --no-project --with markdownify python -I "$T/extract_se.py" "$W/se.jsonl" "$@"
rm -rf "$W/se-xml"
python3 -I "$T/assemble.py" "$H" "$W"
