"""README files and documentation pages from codeparrot/github-code shards -> doc candidates.

The dataset is a GitHub snapshot from Google BigQuery, uploaded to Hugging Face on 2022-02-16, so every file in it
existed before that date. Kept: README files at the top of a repository or of a package folder, and Markdown pages
under docs/ or doc/. Not kept: vendored copies (node_modules, vendor, third_party ...), changelogs, licenses,
contribution and conduct templates, issue templates, and READMEs that a project generator wrote.

Usage: uv run --with pyarrow python -I extract_docs.py <out.jsonl> <shard.parquet> [...]
"""
import os, re, sys

import pyarrow.parquet as pq

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as c

SNAPSHOT = "2022-02-16"
VENDOR = re.compile(r"(^|/)(node_modules|vendor|vendors|third_party|third-party|thirdparty|external|extern|deps|lib|libs|"
                    r"libraries|bower_components|packages/[^/]+/node_modules|site-packages|_site|public|dist|build|\.github|"
                    r"Pods|Carthage)/", re.I)
SKIP_NAME = re.compile(r"^(changelog|changes|history|license|licence|copying|contributing|code_of_conduct|"
                       r"pull_request_template|issue_template|bug_report|feature_request|security|authors|todo|notice|"
                       r"releases?|release_notes|news|support|funding|maintainers|governance)", re.I)
GENERATED = re.compile(r"bootstrapped with \[?Create React App|generated with \[Angular CLI|This README would normally document|"
                       r"## Project setup\s+```|Welcome to your new Gatsby|Laravel is a web application framework|"
                       r"This is a \[Next\.js\]|npx create-next-app|This template should help get you started|"
                       r"Welcome to GitHub Pages|You can use the \[editor on GitHub\]|cookiecutter|"
                       r"This project was generated with|Lorem ipsum|## Available Scripts|"
                       r"After checking out the repo, run `bin/setup`|Licensed to the Apache Software Foundation|"
                       r"Licensed under the Apache License|Permission is hereby granted, free of charge", re.I)


def main(out, *shards):
    rows = []
    for path in shards:
        t = pq.read_table(path, columns=["repo_name", "path", "content", "license"]).to_pylist()
        n = 0
        for r in t:
            p = r["path"]
            if not re.search(r"\.(md|markdown)$", p, re.I):
                continue
            name = p.rsplit("/", 1)[-1]
            depth = p.count("/")
            is_readme = name.lower().startswith("readme")
            is_docpage = bool(re.search(r"(^|/)docs?/", p, re.I)) and not is_readme
            if not (is_readme or is_docpage) or SKIP_NAME.match(name) or VENDOR.search(p):
                continue
            if is_readme and depth > 2:
                continue
            text = r["content"].replace("\r\n", "\n").strip()
            if GENERATED.search(text):
                continue
            # key=value data files kept under docs/ are not documentation
            if len(re.findall(r"^[\w.]+=", text, re.M)) >= 3:
                continue
            m = c.measures(text)
            if not 200 <= m["words"] <= 900 or m["prose_share"] < 0.6:
                continue
            if not c.is_english(text):
                continue
            n += 1
            title = ""
            hm = re.search(r"^\s{0,3}#\s+(.+?)\s*#*\s*$", text, re.M)
            if hm:
                title = hm.group(1)
            rows.append({
                "id": c.short_id("gh", r["repo_name"] + "/" + p), "kind": "doc", "source": "codeparrot/github-code",
                "date": SNAPSHOT, "date_kind": "snapshot", "title": title,
                "site_or_author": "github.com/" + r["repo_name"].split("/")[0], "repo": r["repo_name"], "path": p,
                "url": f"https://github.com/{r['repo_name']}/blob/HEAD/{p}", "license": r["license"],
                "doc_type": "readme" if is_readme else "docs_page", "tags": [], "text": text, **m,
            })
        print(f"docs {os.path.basename(path)}: {len(t)} files, {n} kept", file=sys.stderr)
    c.write_jsonl(out, rows)


if __name__ == "__main__":
    main(*sys.argv[1:])
