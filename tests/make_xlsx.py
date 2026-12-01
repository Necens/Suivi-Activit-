import zipfile, datetime

shared = ["Date", "Type", "Numéro", "Client", "Activité", "Montant HT", "TVA (%)", "Statut",
          "FA-2025-001", "M. Dupont", "Maçonnerie", "FA-2025-002", "SCI Bellevue", "Plomberie",
          "DE-2025-014", "Mme Martin", "Peinture", "Accepté", "En attente"]
# rows: header + 3 data rows, dates as excel serials with date style s="1"
rows = [
    # header (strings)
    [0,1,2,3,4,5,6,7],
]
# data: date serial, type(str), numero(str), client(str), activite(str), HT(num), TVA(num), statut(str)
d1 = (datetime.date(2025,1,15) - datetime.date(1899,12,30)).days  # 45672
d2 = (datetime.date(2025,2,5) - datetime.date(1899,12,30)).days
d3 = (datetime.date(2024,12,20) - datetime.date(1899,12,30)).days

def cell(ref, t, v, s=None):
    sa = f' s="{s}"' if s is not None else ''
    if t == 'n':
        return f'<c r="{ref}"{sa}><v>{v}</v></c>'
    if t == 's':
        return f'<c r="{ref}" t="s"{sa}><v>{v}</v></c>'
    return f'<c r="{ref}" t="{t}"{sa}><v>{v}</v></c>'

sheet_rows = []
for ri, r in enumerate(rows, start=1):
    sheet_rows.append('<row r="%d">' % ri + ''.join(
        cell(chr(65+i)+str(ri), 's', v) for i, v in enumerate(r)) + '</row>')

data = [
    (d1, 1, 8, 9, 10, 4500.0, 20, 17),   # Facture / FA-2025-001 / M. Dupont / Maçonnerie / 4500 / 20 / Accepté? no -> shared 17 = "Accepté" misordered, fix below
    (d2, 1, 11, 12, 13, 890.5, 20, 18),
    (d3, 2, 14, 15, 16, 1200.0, 20, 18),
]
shared = ["Date", "Type", "Numéro", "Client", "Activité", "Montant HT", "TVA (%)", "Statut",
          "FA-2025-001", "M. Dupont", "Maçonnerie", "FA-2025-002", "SCI Bellevue", "Plomberie",
          "DE-2025-014", "Mme Martin", "Peinture", "Facture", "Devis", "Accepté", "En attente"]
# fix: types are strings too -> shared indices: 17=Facture 18=Devis; statut: 19=Accepté 20=En attente
data = [
    (d1, 17, 8, 9, 10, 4500.0, 20, 19),
    (d2, 17, 11, 12, 13, 890.5, 20, 20),
    (d3, 18, 14, 15, 16, 1200.0, 20, 19),
]

for ri, (d, typ, num, cli, act, ht, tva, st) in enumerate(data, start=2):
    cells = [
        cell('A%d'%ri, 'n', d, s=1),
        cell('B%d'%ri, 's', typ),
        cell('C%d'%ri, 's', num),
        cell('D%d'%ri, 's', cli),
        cell('E%d'%ri, 's', act),
        cell('F%d'%ri, 'n', ht),
        cell('G%d'%ri, 'n', tva),
        cell('H%d'%ri, 's', st),
    ]
    sheet_rows.append('<row r="%d">%s</row>' % (ri, ''.join(cells)))

sheet_xml = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
 '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
 '<sheetData>' + ''.join(sheet_rows) + '</sheetData></worksheet>')

shared_xml = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
 '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
 + ''.join('<si><t>%s</t></si>' % s for s in shared) + '</sst>')

styles_xml = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
 '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
 '<numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts>'
 '<fonts count="1"><font/></fonts><fills count="1"><fill/></fills><borders count="1"><border/></borders>'
 '<cellStyleXfs count="1"><xf/></cellStyleXfs>'
 '<cellXfs count="2"><xf/><xf numFmtId="164" applyNumberFormat="1"/></cellXfs>'
 '</styleSheet>')

workbook_xml = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
 '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
 '<sheets><sheet name="Ventes" sheetId="1" r:id="rId1"/></sheets></workbook>')

rels_xml = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
 '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
 '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
 '</Relationships>')

with zipfile.ZipFile('/workspace/github__Necens__Suivi-Activit-/tests/sample.xlsx', 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')
    z.writestr('xl/workbook.xml', workbook_xml)
    z.writestr('xl/_rels/workbook.xml.rels', rels_xml)
    z.writestr('xl/sharedStrings.xml', shared_xml)
    z.writestr('xl/styles.xml', styles_xml)
    z.writestr('xl/worksheets/sheet1.xml', sheet_xml)
print('sample.xlsx written')
