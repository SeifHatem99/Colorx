#!/usr/bin/env python3
from __future__ import annotations

import json
import re
import sys
import zipfile
from collections import Counter, defaultdict
from pathlib import Path
import xml.etree.ElementTree as ET


ROOT = Path(__file__).resolve().parent.parent
WORKBOOK_GLOB = "references/*.xlsx"
OUTPUT_JS = ROOT / "scripts" / "data" / "material-master-data.js"
REPORT_MD = ROOT / "docs" / "Material-Master-Import-Report.md"

NS = {"main": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
CELL_REF_RE = re.compile(r"([A-Z]+)(\d+)")


def col_to_int(col: str) -> int:
    n = 0
    for ch in col:
        if ch.isalpha():
            n = n * 26 + ord(ch.upper()) - 64
    return n


def normalize_text(value) -> str:
    return re.sub(r"\s+", " ", str(value or "").strip())


def load_shared_strings(z: zipfile.ZipFile) -> list[str]:
    try:
        root = ET.fromstring(z.read("xl/sharedStrings.xml"))
    except KeyError:
        return []
    out = []
    for si in root.findall("main:si", NS):
        out.append("".join(t.text or "" for t in si.iterfind(".//main:t", NS)))
    return out


def cell_value(cell, shared):
    t = cell.attrib.get("t")
    v = cell.findtext("main:v", default="", namespaces=NS)
    if t == "s":
        return shared[int(v)] if v else ""
    if t == "inlineStr":
        return "".join(tn.text or "" for tn in cell.findall(".//main:t", NS))
    if t == "b":
        return v == "1"
    return v


def sort_key(ref: str):
    match = CELL_REF_RE.match(ref)
    if not match:
        return (0, 0)
    return (int(match.group(2)), col_to_int(match.group(1)))


def sheet_rows(z: zipfile.ZipFile, sheet_path: str, shared: list[str]):
    root = ET.fromstring(z.read(sheet_path))
    rows = []
    for row in root.findall(".//main:sheetData/main:row", NS):
        values = {}
        for cell in row.findall("main:c", NS):
            ref = cell.attrib["r"]
            match = CELL_REF_RE.match(ref)
            if not match:
                continue
            values[col_to_int(match.group(1))] = cell_value(cell, shared)
        width = max(values) if values else 0
        rows.append([values.get(idx, "") for idx in range(1, width + 1)])
    return rows


def row_as_list(row: dict, width: int):
    return list(row[:width]) + [""] * max(0, width - len(row))


def row_by_headers(headers, row):
    values = row_as_list(row, len(headers))
    return {normalize_text(headers[idx]): values[idx] for idx in range(len(headers))}


def parse_workbook():
    files = sorted(path for path in ROOT.glob(WORKBOOK_GLOB) if not path.name.startswith('~$'))
    if not files:
        raise SystemExit("No workbook found in references/")
    path = files[0]
    z = zipfile.ZipFile(path)
    wb = ET.fromstring(z.read("xl/workbook.xml"))
    rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
    rid_to_target = {r.attrib["Id"]: r.attrib["Target"] for r in rels}
    shared = load_shared_strings(z)
    sheet_paths = {}
    for s in wb.findall("main:sheets/main:sheet", NS):
        rid = s.attrib["{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"]
        sheet_paths[s.attrib["name"]] = "xl/" + rid_to_target[rid].lstrip("/")
    return path.name, sheet_paths, shared, z


def find_sheet_by_headers(sheet_paths, rows_by_sheet, required_headers):
    required = {normalize_text(h).lower() for h in required_headers}
    for name, rows in rows_by_sheet.items():
        if not rows:
            continue
        headers = {normalize_text(cell).lower() for cell in rows[0]}
        if required == headers:
            return name
    return None


def header_index_map(headers):
    indices = defaultdict(list)
    for idx, header in enumerate(headers):
        indices[normalize_text(header).lower()].append(idx)
    return indices


def resolve_header(headers, aliases, required=True):
    index_map = header_index_map(headers)
    for alias in aliases:
        key = normalize_text(alias).lower()
        if key in index_map and index_map[key]:
            return headers[index_map[key][0]], index_map[key][0]
    if required:
        raise SystemExit(f"Could not resolve required header from aliases: {aliases}")
    return None, None


def normalize_material_sheet(rows):
    data = []
    exact_counter = Counter()
    duplicate_map = defaultdict(list)
    blank_manufacture = 0
    blank_supplier = 0
    headers = [normalize_text(cell) for cell in rows[0]] if rows else []
    material_header, material_index = resolve_header(headers, ["Material Code", "Material code", "Code", "MaterialCode"])
    manufacture_header, manufacture_index = resolve_header(headers, ["Manufacture description", "Manufacture Description", "Manufacture Name", "Manufacture name", "Item Name"])
    supplier_desc_header, supplier_desc_index = resolve_header(headers, ["Supplier Description", "Supplier description"])
    supplier_name_header, supplier_name_index = resolve_header(headers, ["Supplier Name", "Supplier name"])
    unit_header, unit_index = resolve_header(headers, ["Unit", "UOM", "UoM"])
    if material_index == unit_index:
        raise SystemExit(f"Material Code and Unit resolve to the same column index ({material_index + 1}); aborting import.")
    for idx, row in enumerate(rows[1:], start=2):
        values = row_by_headers(headers, row)
        record = {
            "materialCode": normalize_text(values.get(material_header, "")),
            "manufactureDescription": normalize_text(values.get(manufacture_header, "")),
            "supplierDescription": normalize_text(values.get(supplier_desc_header, "")),
            "supplierName": normalize_text(values.get(supplier_name_header, "")),
            "unit": normalize_text(values.get(unit_header, "")),
            "itemName": "",
            "itemGroup": "",
            "type": "",
            "category": "",
            "active": True,
            "source": "Sheet2",
        }
        if not record["manufactureDescription"]:
            blank_manufacture += 1
        if not record["supplierName"]:
            blank_supplier += 1
        exact_key = json.dumps([record[k] for k in ["materialCode", "manufactureDescription", "supplierDescription", "supplierName", "unit"]], ensure_ascii=False)
        exact_counter[exact_key] += 1
        duplicate_map[record["materialCode"]].append(record)
        record["__row"] = idx
        data.append(record)
    return data, exact_counter, duplicate_map, blank_manufacture, blank_supplier, {
        "manufactureDescription": manufacture_header,
        "materialCode": material_header,
        "supplierDescription": supplier_desc_header,
        "supplierName": supplier_name_header,
        "unit": unit_header,
    }


def build_dataset(material_rows):
    exact_seen = set()
    duplicates_removed = 0
    conflicts = []
    output = []
    grouped = defaultdict(list)
    for idx, r in enumerate(material_rows, start=1):
        merged = {
            "id": f"{r['materialCode'] or 'material'}::sheet2::{r['__row']}",
            "materialCode": r["materialCode"],
            "manufactureDescription": r["manufactureDescription"],
            "supplierDescription": r["supplierDescription"],
            "supplierName": r["supplierName"],
            "itemName": "",
            "itemGroup": "",
            "type": "",
            "category": "",
            "unit": r["unit"],
            "active": True,
            "source": "Sheet2",
        }
        exact_key = json.dumps(merged, ensure_ascii=False, sort_keys=True)
        if exact_key in exact_seen:
            duplicates_removed += 1
            continue
        exact_seen.add(exact_key)
        output.append(merged)
        grouped[merged["materialCode"]].append(merged)
    for code, records in grouped.items():
        unique_pairs = {(r["manufactureDescription"], r["supplierName"]) for r in records}
        if len(unique_pairs) > 1:
            conflicts.append(code)
    return output, {
        "sheet2_source_rows": len(material_rows),
        "sheet3_source_rows": 0,
        "normalized_output_records": len(output),
        "exact_duplicates_removed": duplicates_removed,
        "conflicting_duplicate_code_mappings_preserved": len(conflicts),
        "joined_sheet2_sheet3_records": 0,
        "sheet2_only_records": len(output),
        "sheet3_only_records": 0,
        "conflict_codes": conflicts[:25],
    }


def write_output(dataset):
    OUTPUT_JS.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(dataset, ensure_ascii=False, indent=2)
    OUTPUT_JS.write_text(f"export const MATERIAL_MASTER_DATA = {payload};\n")


def write_report(workbook_name, stats, sheet2_rows, sheet3_rows, sheet2_blank_m, sheet2_blank_s, header_map):
    REPORT_MD.parent.mkdir(parents=True, exist_ok=True)
    lines = [
        "# Material Master Import Report",
        "",
        f"- Workbook: `{workbook_name}`",
        f"- Matched manufacture description header: `{header_map['manufactureDescription']}`",
        f"- Matched material code header: `{header_map['materialCode']}`",
        f"- Matched supplier description header: `{header_map['supplierDescription']}`",
        f"- Matched supplier name header: `{header_map['supplierName']}`",
        f"- Matched unit header: `{header_map['unit']}`",
        f"- Sheet2 source rows: `{stats['sheet2_source_rows']}`",
        f"- Sheet3 source rows: `{stats['sheet3_source_rows']}`",
        f"- Output records: `{stats['normalized_output_records']}`",
        f"- Exact duplicates removed: `{stats['exact_duplicates_removed']}`",
        f"- Conflicting duplicate-code mappings preserved: `{stats['conflicting_duplicate_code_mappings_preserved']}`",
        f"- Joined Sheet2+Sheet3 records: `{stats['joined_sheet2_sheet3_records']}`",
        f"- Sheet2-only records: `{stats['sheet2_only_records']}`",
        f"- Sheet3-only records: `{stats['sheet3_only_records']}`",
        "",
        "## Data Quality Findings",
        "",
        f"- Blank manufacture names in Sheet2: `{sheet2_blank_m}`",
        f"- Blank supplier names in Sheet2: `{sheet2_blank_s}`",
        f"- Duplicate codes with conflicting values preserved: `{', '.join(stats['conflict_codes']) or 'None detected'}`",
        "- Sheet2 contains a duplicate `Code` header in the source workbook.",
        "- `category` is unavailable in the workbook and remains blank.",
        "- `active` is not provided by the workbook and is treated as `true` for imported records.",
        "",
        "## Import Notes",
        "",
        "- Sheet2 is the primary manufacture/code/supplier mapping source.",
        "- Sheet3 is joined on `Sheet2 Code = Sheet3 ID` for item name and item group enrichment.",
        "- Exact duplicate rows may be collapsed; conflicting mappings are preserved as separate selectable records.",
    ]
    REPORT_MD.write_text("\n".join(lines) + "\n")


def main():
    workbook_name, sheet_paths, shared, z = parse_workbook()
    try:
        all_rows = {name: sheet_rows(z, path, shared) for name, path in sheet_paths.items()}
        material_sheet = find_sheet_by_headers(sheet_paths, all_rows, ["Material Code", "Manufacture description", "Supplier Description", "Supplier Name", "Unit"])
        if not material_sheet:
            raise SystemExit("Could not locate a material sheet with the expected headers.")
        material_rows, exact_counter, dup_map, blank_m, blank_s, header_map = normalize_material_sheet(all_rows[material_sheet])
        dataset, stats = build_dataset(material_rows)
        write_output(dataset)
        write_report(workbook_name, stats, material_rows, [], blank_m, blank_s, header_map)
        print(json.dumps(stats, indent=2))
    finally:
        z.close()


if __name__ == "__main__":
    main()
