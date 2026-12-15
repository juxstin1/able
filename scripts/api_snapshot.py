"""Collect the inputs for the Able API map. No Live connection or patch execution.

python scripts/api_snapshot.py             # reuse the pinned public references
python scripts/api_snapshot.py --refresh   # download fresh reference pages
python scripts/api_snapshot.py --cache out/api-source  # parse existing HTML
"""
import argparse
import ast
import concurrent.futures
import datetime
import json
import re
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CLIENT = ROOT / "node_modules/ableton-js"
INSTALLED = Path.home() / "Documents/Ableton/User Library/Remote Scripts/AbletonJS"
SNAPSHOT = ROOT / "lib/api-snapshot.json"
LOM = "https://docs.cycling74.com/apiref/lom/"
PYTHON = "https://midiremotescripts.structure-void.com/reference/live12/"


def page_data(html):
    data = re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', html, re.S)
    return json.loads(data[1])["props"]["pageProps"]


def lom_members(html):
    members = {}
    sections = re.split(r'<h2 id="([^"]+)"[^>]*>', html)
    for section, body in zip(sections[1::2], sections[2::2]):
        blocks = re.split(r'<h3 id="(\w+)">', body)
        for name, block in zip(blocks[1::2], blocks[2::2]):
            kind = {"properties": "property", "children": "child", "functions": "function"}[section]
            access = re.findall(r'<span class="c74-tag">([^<>]+)</span>', block)
            if name in members or (not access and kind != "function") or set(access) - {"get", "set", "observe"}:
                raise ValueError(f"Unexpected LOM member {name}: {access}")
            heading = block.split("</h3>", 1)[0]
            value_type = re.sub("<[^>]+>", "", heading)[len(name):].strip()
            members[name] = {"kind": kind, "access": access or ["call"]}
            if value_type:
                members[name]["type"] = value_type
    expected = [h["id"] for h in page_data(html)["page"]["headings"] if h["depth"] == 3]
    if list(members) != expected:
        raise ValueError("LOM headings and parsed members disagree")
    return members


def python_classes(module, html):
    # Count public names once. The runtime pages repeat Device members on every subclass.
    sections = re.split(r'<h3 [^>]*>class <code>(\w+)\((\w+)\)</code>', html)
    functions = re.findall(r'<h3 [^>]*><code>([a-z]\w*)\(', sections[0])
    if functions:
        yield "Live." + module, dict(module=module, base="module", properties=[], functions=functions, listeners=[])
    for name, base, body in zip(sections[1::3], sections[2::3], sections[3::3]):
        if base in {"enum", "Exception"}:
            continue
        props = re.findall(r'<li><code>([a-z]\w*)</code>', body)
        methods = re.findall(r'<h5 [^>]*><code>([a-z]\w*)\(', body)
        listeners = [m[4:-9] for m in methods if m.startswith("add_") and m.endswith("_listener")]
        # Nested types (View, monitoring_states and the mixer enums) aren't operations.
        calls = [m for m in methods if not m.endswith("_listener") and
                 m not in {"monitoring_states", "panning_modes", "crossfade_assignments"}]
        if props or calls or listeners:
            yield name, dict(module=module, base=base, properties=props, functions=calls, listeners=listeners)


def reference(cache):
    def read(name, url):
        if cache:
            return (cache / (name + ".html")).read_text(encoding="utf8")
        with urllib.request.urlopen(url, timeout=30) as r:
            return r.read().decode()

    index = read("lom", LOM)
    version = re.search(r"refers to Ableton Live version ([\d.]+)", index)[1]
    pages = {item["title"]: item["path"].split("/")[-1] for item in page_data(index)["toc"][1:]}
    sitemap = read("sitemap", "https://midiremotescripts.structure-void.com/sitemap.xml")
    modules = sorted(set(re.findall(re.escape(PYTHON) + r"Live\.(\w+)\.runtime/", sitemap)))
    if len(pages) < 45 or len(modules) < 43:
        raise ValueError("Incomplete API index")
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        lom = dict(zip(pages, pool.map(lambda c: lom_members(read("lom-" + c, LOM + pages[c] + "/")), pages)))
        raw = list(pool.map(lambda m: read("py-" + m, PYTHON + "Live." + m + ".runtime/"), modules))
    py = {}
    for module, html in zip(modules, raw):
        if f"<code>Live.{module}</code> (runtime)" not in html:
            raise ValueError(f"Unexpected runtime page for {module}")
        for cls, data in python_classes(module, html):
            if cls in py:
                raise ValueError(f"Duplicate class {cls}")
            py[cls] = data
    for data in py.values():
        base = data["base"]
        while base in py:
            for key in ("properties", "functions", "listeners"):
                data[key] = [x for x in data[key] if x not in py[base][key]]
            base = py[base]["base"]
    if "create_take_lane" not in py["Track"]["functions"] or "name" not in lom["Track"]:
        raise ValueError("Reference is incomplete")
    return dict(date=str(datetime.date.today()), version=version, lomUrl=LOM, pythonUrl=PYTHON,
                pages=pages, lom=lom, modules=modules, python=py)


def client_bindings():
    """Read the installed d.ts and JS in pairs. Ignore empty and private stubs."""
    ns = CLIENT / "ns"
    generic = (ns / "index.js").read_text()
    if not all(f"this.ableton.{m}(" in generic for m in ("getProp", "setProp", "addPropListener")):
        raise ValueError("Namespace accessors changed")
    bindings = {}
    for file in sorted(ns.glob("*.d.ts")):
        if file.name == "index.d.ts":
            continue
        types = file.read_text(encoding="utf8")
        js = file.with_suffix("").with_suffix(".js").read_text(encoding="utf8")
        name = re.search(r'export declare class (\w+) extends Namespace<', types)[1]
        route = re.search(r'super\(ableton, "([^"]+)"', js)[1]
        item = dict(namespace=route)
        for interface, access in [("Gettable", "get"), ("Settable", "set"), ("Observable", "observe")]:
            body = re.search(r"interface " + interface + r"Properties \{(.*?)\n\}", types, re.S)[1]
            item[access] = re.findall(r"^    (\w+)\??:", body, re.M)
        if "view = new " in js and re.search(r"^    view: \w+View;", types, re.M):
            item["get"].append("view")
        calls = {}
        for method, body in re.findall(r"^    (?:async )?(\w+)\([^\n]*\) \{\n(.*?)^    \}", js, re.M | re.S):
            if not re.search(r"^    " + method + r"\(", types, re.M):
                continue
            wire = re.search(r'this\.send(?:Cached)?Command\("(\w+)"', body)
            if not wire:
                wire = re.search(r'this\.ableton\.sendCommand\(\{\s*ns: this.ns,\s*name: "(\w+)"', body)
            if wire:
                calls[wire[1]] = method
        item["calls"] = calls
        bindings[re.sub(r"View$", ".View", name)] = item
    return bindings


def bridge(folder):
    """Parse only. Never import a Remote Script, which runs inside Live."""
    def parse(name):
        return ast.parse((folder / (name + ".py")).read_text(encoding="utf-8-sig"))

    routes = {}
    for node in ast.walk(parse("AbletonJS")):
        if not isinstance(node, ast.Assign):
            continue
        target = ast.unparse(node.targets[0])
        if target == "self.handlers" and isinstance(node.value, ast.Dict):
            routes.update({k.value: v.func.id for k, v in zip(node.value.keys, node.value.values)})
        if target.startswith("self.handlers[") and isinstance(node.value, ast.Call):
            routes[node.targets[0].slice.value] = node.value.func.id
    if not {"song", "clip", "track"} <= routes.keys():
        raise ValueError("Unexpected handler registry")
    result = {}
    for ns, name in sorted(routes.items()):
        cls = next(c for c in parse(name).body if isinstance(c, ast.ClassDef) and c.name == name)
        result[ns] = [fn.name for fn in cls.body if isinstance(fn, ast.FunctionDef)
                      and any(a.arg == "ns" for a in fn.args.args)]
    return result


def direct_calls():
    """Only literal namespace + command pairs in Able's own code, never arbitrary user ops."""
    found = {}
    for file in sorted((ROOT / "lib").rglob("*.ts")):
        for line in file.read_text(encoding="utf8").splitlines():
            match = re.search(r'\{ ns: "([\w-]+)", nsid: [^,]+, name: "(\w+)"', line)
            if match and not line.strip().startswith("//"):
                found[match[1] + "." + match[2]] = file.relative_to(ROOT).as_posix()
    return found


def inspection(folder, handlers):
    """Capture the allowlist of the installed handler without loading Live."""
    if "get_prop" not in handlers.get("inspect", []):
        return {}
    tree = ast.parse((folder / "Inspect.py").read_bytes())
    tables = {node.targets[0].id: ast.literal_eval(node.value) for node in tree.body
              if isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name)
              and node.targets[0].id in {"CHILDREN", "FIELDS", "DEVICE_FIELDS"}}
    return dict(children=tables["CHILDREN"], fields=tables["FIELDS"], devices=tables.get("DEVICE_FIELDS", {}))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--refresh", action="store_true")
    source.add_argument("--cache", type=Path)
    parser.add_argument("--remote", type=Path, default=INSTALLED)
    args = parser.parse_args()
    ref = reference(args.cache) if args.refresh or args.cache else json.loads(SNAPSHOT.read_text())["reference"]
    stock = bridge(CLIENT / "midi-script")
    handlers = bridge(args.remote)
    extra = {ns: sorted(set(names) - set(stock.get(ns, []))) for ns, names in handlers.items()}
    snapshot = dict(reference=ref, clientVersion=json.loads((CLIENT / "package.json").read_text())["version"],
                    client=client_bindings(), handlers=handlers, extraHandlers={k: v for k, v in extra.items() if v},
                    direct=direct_calls(), inspection=inspection(args.remote, handlers))
    # Keep one line per member and short list, even for the larger classes.
    pretty = json.dumps(snapshot, indent=2)
    pretty = re.sub(r'\{[^{}]*"kind": "[a-z]+",[^{}]*\}', lambda m: json.dumps(json.loads(m[0])), pretty)
    pretty = re.sub(r'\[\n[^][]+\]', lambda m: json.dumps(json.loads(m[0])), pretty)
    SNAPSHOT.write_text(pretty + "\n", encoding="utf8")
    print(f"Scanned {len(ref['pages'])} LOM pages, {len(ref['modules'])} Python modules, {len(handlers)} namespaces")


if __name__ == "__main__":
    main()
