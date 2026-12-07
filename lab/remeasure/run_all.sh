#!/bin/zsh
# Whole pipeline of the paired re-measurement, from downloads to tables and the levels file. Run from anywhere;
# nothing here reads the downloads as code. See lab/README.md, "Levels from matched pairs".
#   REPO    writehuman checkout whose cli/src and lab/patterns.json are used (default: this one)
#   PACKS   folder with en.json, the candidate pack being measured (format 1, as build.py writes it)
#   M       work folder (raw/ downloads, work/ intermediates, tables/ results)
#   PAIRS   corpus of matched pairs (lab/pairs, laid out like rules_on_pairs.py reads it), for stage 1b
#   TWEETS  optional jsonl of matched short posts (stage 1b reports them apart)
#   CUTS    optional levels_summary.json of an earlier run: keep its two score cut-offs (levels.py --cuts)
# For other data, replace prepare.py by anything that writes work/docs.jsonl with one JSON object per line:
# corpus, stype, topic, side (H or M), model, family, split (est or chk), hape_build (false if unknown), text.
set -e
S=${0:A:h}
REPO=${REPO:-${S:h:h}}
PACKS=${PACKS:?set PACKS to the folder with the candidate pack en.json}
M=${M:?set M to a work folder}
PAIRS=${PAIRS:?set PAIRS to the corpus of matched pairs}
TWEETS=${TWEETS:-}
NW=${NW:-8}
RANKINGS=(pack_lb lb lb_docs30 lb_docs100 lb_doc lb_docs30_shared lb_docs30_noskel pack_veto_ub2 pack_cap_ub
          pack_cap_rr20 pack_cap_ub_noskel pack_cap_ub_fams2 pack_cap_ub_noskel_fams2)
mkdir -p $M/raw/llmtrace $M/raw/hape $M/work/p1 $M/tables
cd $S
# 0. downloads (skipped when present)
[ -f $M/raw/llmtrace/train.jsonl ] || curl -sSL --retry 5 -o $M/raw/llmtrace/train.jsonl \
  "https://huggingface.co/datasets/iitolstykh/LLMTrace_classification/resolve/main/train.jsonl"
for f in gpt-4o-2024-08-06 gpt-4o-mini-2024-07-18 llama-3-70B-Instruct llama-3-8B-Instruct human-chunk-2; do
  [ -f $M/raw/hape/hape-text_$f.parquet ] || curl -sSL --retry 5 -o $M/raw/hape/hape-text_$f.parquet \
    "https://huggingface.co/datasets/browndw/human-ai-parallel-corpus/resolve/main/text_data/hape-text_$f.parquet"
done
# 1. matched documents and the split
uv run --quiet --with pyarrow python -I prepare.py $M/raw $M/work/docs.jsonl
# 2. pass 1: counts per document and key (+ the original analyze() on the check split for verification)
for w in $(seq 0 $((NW - 1))); do node --max-old-space-size=6144 collect.ts $REPO $PACKS $M/work/docs.jsonl $M/work/p1 $w $NW --verify 2> $M/work/p1/log.$w & done; wait
# 3. paired ratios and rankings
uv run --quiet --with numpy python -I measure.py $M/work/docs.jsonl $M/work/p1 $PACKS/en.json $M/tables $M/work
# 4. pass 2: skeleton overlap resolution per ranking on the check split
rm -rf $M/work/curves
for w in $(seq 0 $((NW - 1))); do node --max-old-space-size=6144 curves.ts $REPO $PACKS $M/work/docs.jsonl $M/work $w $NW $RANKINGS 2> $M/work/curves.log.$w & done; wait
# 5. tables, example sentences, tables again with the examples, family breakdown, plot, hand check
rm -f $M/work/examples.tsv
uv run --quiet --with numpy python -I report.py $M/work/docs.jsonl $M/work/p1 $M/work $M/tables
node examples.ts $REPO $PACKS $M/work/docs.jsonl $M/work $NW
uv run --quiet --with numpy python -I report.py $M/work/docs.jsonl $M/work/p1 $M/work $M/tables
uv run --quiet --with numpy python -I family_cut.py $M/work/docs.jsonl $M/work/p1 $M/work $M/tables \
  pack_cap_ub_noskel:$(awk -F'\t' '$1=="pack_cap_ub_noskel" && $2=="llmtrace" && $3=="3" {print $4}' $M/tables/curve_points.tsv) \
  lb_docs30_noskel:$(awk -F'\t' '$1=="lb_docs30_noskel" && $2=="llmtrace" && $3=="3" {print $4}' $M/tables/curve_points.tsv)
uv run --quiet --with matplotlib python -I plot_curves.py $M/tables $M/curves.png
uv run --quiet --with numpy python -I handcheck.py $M/work/docs.jsonl $M/work/p1 $PACKS/en.json $M/tables/entries.tsv > $M/work/handcheck.out

# ---------------------------------------------------------------- stage 1b and 1c (copies removed, Claude corpus,
# tweets, levels file, new units). Everything goes to work1b/; the tables are copied to tables/ with suffix _1b.
W=$M/work1b
mkdir -p $W/p1 $W/tables $W/new_all $W/new_est
[ -f $M/raw/hape/hape-text_human-chunk-1.parquet ] || curl -sSL --retry 5 -o $M/raw/hape/hape-text_human-chunk-1.parquet \
  "https://huggingface.co/datasets/browndw/human-ai-parallel-corpus/resolve/main/text_data/hape-text_human-chunk-1.parquet"
uv run --quiet --with pyarrow python -I prepare.py $M/raw $W/docs.jsonl $PAIRS $TWEETS
for w in $(seq 0 $((NW - 1))); do node --max-old-space-size=6144 collect.ts $REPO $PACKS $W/docs.jsonl $W/p1 $w $NW --verify 2> $W/p1/log.$w & done; wait
uv run --quiet --with numpy python -I measure.py $W/docs.jsonl $W/p1 $PACKS/en.json $W/tables $W
rm -rf $W/curves
for w in $(seq 0 $((NW - 1))); do node --max-old-space-size=6144 curves.ts $REPO $PACKS $W/docs.jsonl $W $w $NW $RANKINGS 2> $W/curves.log.$w & done; wait
rm -f $W/examples.tsv
uv run --quiet --with numpy python -I report.py $W/docs.jsonl $W/p1 $W $W/tables
node examples.ts $REPO $PACKS $W/docs.jsonl $W $NW
uv run --quiet --with numpy python -I report.py $W/docs.jsonl $W/p1 $W $W/tables
uv run --quiet --with numpy python -I levels.py $W/docs.jsonl $W/p1 $W $W/tables ${CUTS:+--cuts $CUTS}  # pack levels, cut scores
for mode in all est; do
  uv run --quiet --with numpy --with wordfreq python -I new_units.py $W/docs.jsonl $PACKS/en.json $REPO/lab $W $W/new_$mode $mode
done
uv run --quiet --with numpy python -I levels.py $W/docs.jsonl $W/p1 $W $W/tables $W/new_all ${CUTS:+--cuts $CUTS}  # adds the "new" block
node newcount.ts $REPO $PACKS $W/docs.jsonl $W/tables/levels_en.tsv $W/nc_without.tsv $NW
node newcount.ts $REPO $PACKS $W/docs.jsonl $W/tables/levels_en.tsv $W/nc_with_all.tsv $NW $W/new_all/new_units.tsv
node newcount.ts $REPO $PACKS $W/docs.jsonl $W/tables/levels_en.tsv $W/nc_with_est.tsv $NW $W/new_est/new_units.tsv
python3 -I newadd.py $W/docs.jsonl $W/tables/new_units_effect.tsv without=$W/nc_without.tsv with_all=$W/nc_with_all.tsv with_est=$W/nc_with_est.tsv
uv run --quiet --with numpy python -I family_cut.py $W/docs.jsonl $W/p1 $W $W/tables \
  pack_cap_ub_noskel:$(grep -cP "^pack\t.*\t(word|phrase|regex)\t[^\t]*\terror$" $W/tables/levels_en.tsv)
uv run --quiet --with matplotlib python -I plot_curves.py $W/tables $M/curves_1b.png 1b
T=$M/tables
for f in $W/tables/*; do b=$(basename $f); case $b in levels_en.tsv) cp $f $T/levels_en.tsv;; *.tsv.gz) cp $f $T/${b%.tsv.gz}_1b.tsv.gz;; *.tsv) cp $f $T/${b%.tsv}_1b.tsv;; esac; done
cp $W/new_all/new_units.tsv $T/new_units.tsv; cp $W/new_est/new_units.tsv $T/new_units_est_only.tsv; cp $W/docs.jsonl.copies.tsv $T/copies_1b.tsv
