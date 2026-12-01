"""Génère un vrai fichier .xls (OLE2/CFB + BIFF8) pour les tests."""
import struct, math

def rec(rid, payload):
    return struct.pack('<HH', rid, len(payload)) + payload

def bof(dt, ver=0x0600):
    return rec(0x0809, struct.pack('<HHIIII', ver, dt, 0, 0, 0, 0))

def sst_string(s):
    b = s.encode('utf-16-le')
    return struct.pack('<HB', len(s), 0x01) + b

strings = ['Date', 'Type', 'Numéro', 'Client', 'Activité', 'Montant HT', 'TVA (%)', 'Statut',
           'FA-2025-001', 'M. Dupont', 'Maçonnerie', 'FA-2025-002', 'SCI Bellevue', 'Plomberie',
           'DE-2025-014', 'Mme Martin', 'Peinture', 'Facture', 'Devis', 'Accepté', 'En attente',
           'Ventes']

# --- Global substream ---
glob = bof(0x0005)
glob += rec(0x0042, struct.pack('<H', 1252))            # codepage
glob += rec(0x00E0, struct.pack('<HHHHH', 0, 0, 0, 0, 0))        # XF 0 : standard
glob += rec(0x00E0, struct.pack('<HHHHH', 0, 14, 0, 0, 0))       # XF 1 : format date (builtin 14)
glob += rec(0x041E, struct.pack('<HHB', 164, len('dd/mm/yyyy'), 0x01) + 'dd/mm/yyyy'.encode('utf-16-le'))
sst_payload = struct.pack('<II', len(strings), len(strings)) + b''.join(sst_string(s) for s in strings)
glob += rec(0x00FC, sst_payload)

# --- Sheet substream ---
sheet = bof(0x0010)
sheet += rec(0x0200, struct.pack('<IIHHB', 0, 3, 0, 7, 0))  # DIMENSIONS

def labelsst(row, col, ixfe, isst):
    return rec(0x00FD, struct.pack('<HHHI', row, col, ixfe, isst))

def number(row, col, ixfe, val):
    return rec(0x0203, struct.pack('<HHHd', row, col, ixfe, val))

def rk_int(row, col, ixfe, val):
    return rec(0x027E, struct.pack('<HHHi', row, col, ixfe, (val << 2) | 0x02))

def rk_cents(row, col, ixfe, val):
    return rec(0x027E, struct.pack('<HHHi', row, col, ixfe, (int(round(val * 100)) << 2) | 0x03))

def mulrk(row, col_first, ixfe, vals):
    payload = struct.pack('<HH', row, col_first)
    for v in vals:
        payload += struct.pack('<Hi', ixfe, (int(round(v * 100)) << 2) | 0x03)
    payload += struct.pack('<H', col_first + len(vals) - 1)
    return rec(0x00BD, payload)

def formula(row, col, ixfe, val):
    payload = struct.pack('<HHH', row, col, ixfe) + struct.pack('<d', val) + b'\x00' * 6
    return rec(0x0006, payload)

def formula_str(row, col, ixfe, s):
    payload = struct.pack('<HHH', row, col, ixfe)
    payload += b'\xff\xff\xff\xff\x00' + b'\x00' * 7
    rec6 = rec(0x0006, payload)
    strrec = rec(0x0207, sst_string(s))
    return rec6 + strrec

import datetime
def serial(y, m, d):
    return (datetime.date(y, m, d) - datetime.date(1899, 12, 30)).days

# ligne 1 : en-têtes
cols = [0, 1, 2, 3, 4, 5, 6, 7]
for i, c in enumerate(cols):
    sheet += labelsst(1, i, 0, i)
# ligne 2 : facture
sheet += number(2, 0, 1, serial(2025, 1, 15))
sheet += labelsst(2, 1, 0, 17)   # Facture
sheet += labelsst(2, 2, 0, 8)    # FA-2025-001
sheet += labelsst(2, 3, 0, 9)    # M. Dupont
sheet += labelsst(2, 4, 0, 10)   # Maçonnerie
sheet += rk_int(2, 5, 0, 4500)   # RK entier
sheet += rk_int(2, 6, 0, 20)
sheet += labelsst(2, 7, 0, 19)   # Accepté
# ligne 3 : facture avec MULRK (montants) + RK décimal
sheet += number(3, 0, 1, serial(2025, 2, 5))
sheet += labelsst(3, 1, 0, 17)
sheet += labelsst(3, 2, 0, 11)
sheet += labelsst(3, 3, 0, 12)
sheet += labelsst(3, 4, 0, 13)
sheet += mulrk(3, 5, 0, [890.5, 20])
sheet += labelsst(3, 7, 0, 20)
# ligne 4 : devis + RK décimal + formule
sheet += number(4, 0, 1, serial(2024, 12, 20))
sheet += labelsst(4, 1, 0, 18)   # Devis
sheet += labelsst(4, 2, 0, 14)
sheet += labelsst(4, 3, 0, 15)
sheet += labelsst(4, 4, 0, 16)
sheet += rk_cents(4, 5, 0, 1200.0)
sheet += rk_int(4, 6, 0, 20)
sheet += labelsst(4, 7, 0, 19)
sheet += formula(5, 0, 0, 42.5)
sheet += formula_str(6, 0, 0, 'Total OK')
sheet += rec(0x000A, b'')        # EOF

# --- Assemblage du flux Workbook ---
name = 'Ventes'
bs_record_len = 4 + 6 + 2 + 2 * len(name)   # id+len + pos(4)+grbit(2) + cch+flags + nom UTF-16
sheet_pos = len(glob) + bs_record_len + 4   # + l'enregistrement EOF entre BOUNDSHEET et la feuille
bs = struct.pack('<IH', sheet_pos, 0) + bytes([len(name), 0x01]) + name.encode('utf-16-le')
wb = glob + rec(0x0085, bs) + rec(0x000A, b'') + sheet

# padding pour dépasser 4096 octets (évite le mini-flux)
if len(wb) < 4200:
    wb += b'\x00' * (4200 - len(wb))

# --- Conteneur OLE2/CFB ---
SSZ = 512
wb_sectors = math.ceil(len(wb) / SSZ)
total_sectors = 2 + wb_sectors
assert total_sectors <= 128, 'un seul secteur FAT suffit'

fat = [0xFFFFFFFF] * 128
fat[0] = 0xFFFFFFFD              # FATSECT
fat[1] = 0xFFFFFFFE              # répertoire : fin de chaîne
for i in range(wb_sectors):
    fat[2 + i] = 0xFFFFFFFE if i == wb_sectors - 1 else 3 + i

fat_bin = b''.join(struct.pack('<I', v) for v in fat)

def direntry(name, etype, color, left, right, child, start, size):
    n = name.encode('utf-16-le') + b'\x00\x00'
    n = n.ljust(64, b'\x00')
    return n + struct.pack('<HBB', len(name) * 2 + 2, etype, color) + \
        struct.pack('<III', left, right, child) + b'\x00' * 36 + \
        struct.pack('<I', start) + struct.pack('<Q', size)

dirbin = direntry('Root Entry', 5, 1, 0xFFFFFFFF, 0xFFFFFFFF, 1, 0xFFFFFFFE, 0)
dirbin += direntry('Workbook', 2, 1, 0xFFFFFFFF, 0xFFFFFFFF, 0xFFFFFFFF, 2, len(wb))
dirbin += b'\x00' * 128 * 2

header = b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1'
header += b'\x00' * 16
header += struct.pack('<HHH', 0x3E, 3, 0xFFFE)
header += struct.pack('<HH', 9, 6)
header += b'\x00' * 6
header += struct.pack('<I', 0)          # nb secteurs répertoire (v3)
header += struct.pack('<I', 1)          # nb secteurs FAT
header += struct.pack('<I', 1)          # premier secteur du répertoire
header += struct.pack('<I', 0)          # transaction
header += struct.pack('<I', 4096)       # seuil mini-flux
header += struct.pack('<I', 0xFFFFFFFE) # premier secteur mini-FAT
header += struct.pack('<I', 0)          # nb secteurs mini-FAT
header += struct.pack('<I', 0xFFFFFFFE) # premier secteur DIFAT
header += struct.pack('<I', 0)          # nb secteurs DIFAT
difat = [0] + [0xFFFFFFFF] * 108
header += b''.join(struct.pack('<I', v) for v in difat)
assert len(header) == 512

with open('/workspace/github__Necens__Suivi-Activit-/tests/sample.xls', 'wb') as f:
    f.write(header + fat_bin + dirbin + wb)

print('sample.xls écrit :', 512 + 512 + 512 + len(wb), 'octets,', wb_sectors, 'secteurs Workbook')
