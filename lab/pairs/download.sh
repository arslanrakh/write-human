#!/bin/sh
# Download the raw sources into corpus/raw/<source>/ (skips files that are already complete).
R="$1"
mkdir -p "$R/medium-articles" "$R/stackoverflow-posts" "$R/github-code" "$R/fineweb-2021-43" "$R/stackexchange-20221005"
HF=https://huggingface.co/datasets
get() { [ -s "$2" ] && return 0; curl -sSL --retry 5 -o "$2.part" "$1" && mv "$2.part" "$2"; echo "done $2 $(du -h "$2" | cut -f1)"; }
get $HF/fabiochiu/medium-articles/resolve/main/medium_articles.csv $R/medium-articles/medium_articles.csv &
for i in 00020 00045; do get $HF/mikex86/stackoverflow-posts/resolve/main/stackoverflow-posts-$i-of-00058.parquet $R/stackoverflow-posts/stackoverflow-posts-$i-of-00058.parquet; done &
for i in 00000 00001 00002; do get $HF/codeparrot/github-code/resolve/main/data/train-$i-of-01126.parquet $R/github-code/train-$i-of-01126.parquet; done &
get $HF/HuggingFaceFW/fineweb/resolve/main/data/CC-MAIN-2021-43/000_00000.parquet $R/fineweb-2021-43/000_00000.parquet &
for s in cooking bicycles gardening parenting outdoors interpersonal history money travel law pets fitness photo music linguistics philosophy; do get https://archive.org/download/stackexchange_20221005/$s.stackexchange.com.7z $R/stackexchange-20221005/$s.stackexchange.com.7z; done &
wait
