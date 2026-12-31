"""Generates the fictional example files in src/examples/data. Run from the project folder: python3 scripts/make-example-data.py"""
import csv, io, json, random, zipfile
from pathlib import Path
from xml.sax.saxutils import escape

SRC = Path(__file__).parent.parent / "src"
OUT = SRC / "examples/data"
FIRST = "أحمد سارة خالد نورة يوسف ليان عمر ريم فهد هند ماجد جود سالم لمى بدر دانة ناصر غلا طارق شهد".split()
FAMILY = "الزهري السالم المطر النجار الفارس العمري".split()
SUBJECTS = ["رياضيات", "علوم", "لغة عربية", "لغة إنجليزية"]
EXAMS = ["الأول", "الثاني", "الثالث"]
GRADES = ["الأول متوسط", "الثاني متوسط", "الثالث متوسط"]

# The same rows in English. Names of files, sheets and columns come from the dictionary of the interface, so the examples find them.
ENGLISH = json.loads((SRC / "domain/lang/en.json").read_text(encoding="utf-8")) | dict(zip(GRADES, ["Grade 7", "Grade 8", "Grade 9"])) | dict(zip(SUBJECTS, ["Maths", "Science", "Arabic", "English"])) | {"أ": "A", "ب": "B"}
ENGLISH |= dict(zip(FIRST, "Adam Sara Cole Nora Joseph Lena Owen Reem Felix Hannah Marcus Joy Simon Emma Peter Dana Nathan Grace Toby Stella".split()))
ENGLISH |= dict(zip(FAMILY, "Fields Palmer Rivers Carter Knight Brooks".split()))
ENGLISH |= {"نجوم الساحل": "Coast Stars", "صقور الوادي": "Valley Falcons", "اتحاد الواحة": "Oasis United", "أسود الجبل": "Mountain Lions", "رواد المدينة": "City Pioneers", "فرسان الشمال": "Northern Knights"}
ENGLISH |= dict(zip("رامي سعد وليد زياد عادل مازن أنس هيثم باسل كريم جابر نادر لؤي حازم".split(), "Ryan Scott Wayne Zack Aaron Mason Alan Henry Basil Karim Jason Neil Louis Hector".split()))
ENGLISH |= dict(zip("الراشد البحر الصالح الغانم الحداد المنصور".split(), "Rhodes Banks Sharp Gibson Smith Monroe".split()))
ENGLISH |= {"الثاني": "Second", "حارس": "Goalkeeper", "دفاع": "Defender", "وسط": "Midfielder", "هجوم": "Forward", "الشعبة": "Section", "الجولة": "Round", "البطاقات": "Cards", "المنافس": "Opponent"}


def english(v):
    """A person's name is said part by part; anything else must be known, so that no Arabic is left behind."""
    if not isinstance(v, str) or v == "":
        return v
    return ENGLISH[v] if v in ENGLISH else " ".join(ENGLISH[part] for part in v.split(" "))


def learners(name, count, weak, falling, flaws, seed):
    """`weak` learners average below 60 and `falling` ones lose more than 10 points; everyone else is safely above both limits."""
    r = random.Random(seed)
    names = [f"{f} {l}" for l in FAMILY for f in FIRST]
    r.shuffle(names)
    # Difficulty gathers in one grade, so that the gap analysis has something to find.
    order = sorted(range(count), key=lambda i: (i % 3 != 1, r.random()))
    weak_ids, falling_ids = set(order[:weak]), set(order[weak:weak + falling])
    rows = []
    for i in range(count):
        base = r.randint(44, 53) if i in weak_ids else r.randint(80, 88) if i in falling_ids else r.randint(72, 94)
        for subject in SUBJECTS:
            hard = -6 if subject == "رياضيات" else 2
            for e, exam in enumerate(EXAMS):
                drift = -9 * e if i in falling_ids else e
                rows.append([names[i], GRADES[i % 3], "أ" if i % 2 else "ب", subject, exam, max(0, min(100, base + hard + drift + r.randint(-3, 3)))])
    for at, value in flaws.items():
        rows[at][5] = value
    table = [["المتعلم", "الصف", "الشعبة", "المادة", "الامتحان", "الدرجة"], *rows]
    for path, lines in ((OUT / name, table), (OUT / "en" / english(name), [[english(v) for v in row] for row in table])):
        with open(path, "w", newline="", encoding="utf-8-sig") as f:
            csv.writer(f).writerows(lines)


def column(n):
    return chr(65 + n)


def xlsx(path, sheets, rtl):
    """A minimal workbook, written with the standard library only."""
    ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    ct = "application/vnd.openxmlformats-officedocument.spreadsheetml"
    head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'

    def cell(ref, v):
        if v == "":
            return ""
        if isinstance(v, (int, float)):
            return f'<c r="{ref}"><v>{v}</v></c>'
        return f'<c r="{ref}" t="inlineStr"><is><t>{escape(v)}</t></is></c>'

    def put(z, path, text):
        info = zipfile.ZipInfo(path, (2026, 1, 1, 0, 0, 0))
        info.compress_type = zipfile.ZIP_DEFLATED
        z.writestr(info, head + text)

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as z:
        put(z, "[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
            f'<Override PartName="/xl/workbook.xml" ContentType="{ct}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="{ct}.styles+xml"/>'
            + "".join(f'<Override PartName="/xl/worksheets/sheet{i}.xml" ContentType="{ct}.worksheet+xml"/>' for i in range(1, len(sheets) + 1)) + "</Types>")
        put(z, "_rels/.rels", f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>')
        put(z, "xl/workbook.xml", f'<workbook {ns} xmlns:r="{rel}"><sheets>' + "".join(f'<sheet name="{escape(s)}" sheetId="{i}" r:id="rId{i}"/>' for i, s in enumerate(sheets, 1)) + "</sheets></workbook>")
        put(z, "xl/_rels/workbook.xml.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            + "".join(f'<Relationship Id="rId{i}" Type="{rel}/worksheet" Target="worksheets/sheet{i}.xml"/>' for i in range(1, len(sheets) + 1)) + f'<Relationship Id="rId99" Type="{rel}/styles" Target="styles.xml"/></Relationships>')
        put(z, "xl/styles.xml", f'<styleSheet {ns}><fonts count="1"><font/></fonts><fills count="1"><fill/></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="1"><xf/></cellXfs></styleSheet>')
        for i, rows in enumerate(sheets.values(), 1):
            body = "".join(f'<row r="{y}">' + "".join(cell(f"{column(x)}{y}", v) for x, v in enumerate(row)) + "</row>" for y, row in enumerate(rows, 1))
            put(z, f"xl/worksheets/sheet{i}.xml", f'<worksheet {ns}><sheetViews><sheetView{' rightToLeft="1"' if rtl else ""} workbookViewId="0"/></sheetViews><sheetData>{body}</sheetData></worksheet>')
    path.write_bytes(buffer.getvalue())


def league():
    r = random.Random(7)
    clubs = {"نجوم الساحل": 5, "صقور الوادي": 4, "اتحاد الواحة": 3, "أسود الجبل": 3, "رواد المدينة": 2, "فرسان الشمال": 1}
    first = "رامي سعد وليد زياد عادل مازن أنس هيثم باسل كريم جابر نادر لؤي حازم".split()
    family = "الراشد البحر الصالح الغانم الحداد المنصور".split()
    spots = ["حارس"] + ["دفاع"] * 4 + ["وسط"] * 5 + ["هجوم"] * 4
    weight = {"حارس": 0, "دفاع": 1, "وسط": 3, "هجوم": 8}
    squads = {c: [(f"{first[i]} {family[k]}", spots[i]) for i in range(14)] for k, c in enumerate(clubs)}
    names = list(clubs)
    half = []
    for n in range(5):  # circle method: every club meets every other once per half
        ring = [names[0]] + names[1:][n:] + names[1:][:n]
        half.append([(ring[i], ring[5 - i]) for i in range(3)])
    rounds = half + [[(b, a) for a, b in pairs] for pairs in half]
    players = [["اللاعب", "النادي", "المركز", "الجولة", "الدقائق", "الأهداف", "التمريرات الحاسمة", "البطاقات"]]
    matches = [["الجولة", "النادي", "المنافس", "له", "عليه", "النقاط"]]
    for n, pairs in enumerate(rounds, 1):
        for a, b in pairs:
            goals = [min(5, sum(r.random() < 0.16 + clubs[c] * 0.045 for _ in range(6))) for c in (a, b)]
            for club, other, mine, theirs in ((a, b, *goals), (b, a, goals[1], goals[0])):
                matches.append([n, club, other, mine, theirs, 3 if mine > theirs else 1 if mine == theirs else 0])
                squad = squads[club]
                playing = [squad[0]] + sorted(r.sample(squad[1:], 11), key=squad.index)
                w = [weight[p] * (3 if i == 10 else 1) for i, (_, p) in enumerate(playing)]
                scorers = r.choices(range(12), w, k=mine)
                helpers = r.choices(range(12), [1 if p != "حارس" else 0 for _, p in playing], k=mine)
                for i, (player, spot) in enumerate(playing):
                    minutes = 90 if i < 9 else r.randint(55, 90) if i < 11 else r.randint(10, 35)
                    players.append([player, club, spot, n, minutes, scorers.count(i), helpers.count(i), 1 if r.random() < 0.1 else 0])
    # Known flaws for the quality agent: a missing value, an impossible one, and a goal missing from the players sheet.
    players[40][4] = ""
    players[100][4] = 120
    row = next(p for p in players[1:] if p[1] == "صقور الوادي" and p[5] >= 1)
    row[5] -= 1
    name, sheets = "بيانات الدوري.xlsx", {"اللاعبون": players, "المباريات": matches}
    xlsx(OUT / name, sheets, True)
    xlsx(OUT / "en" / english(name), {english(s): [[english(v) for v in row] for row in rows] for s, rows in sheets.items()}, False)


(OUT / "en").mkdir(parents=True, exist_ok=True)
learners("درجات المتعلمين.csv", 60, 9, 5, {10: "", 200: "", 401: "", 77: 105, 333: -5}, 11)
learners("درجات فصل مستقر.csv", 30, 2, 1, {}, 12)
learners("درجات فصل متفوق.csv", 24, 0, 0, {}, 13)
league()
