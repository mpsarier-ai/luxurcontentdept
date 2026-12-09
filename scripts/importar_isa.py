#!/usr/bin/env python3
"""LUXUR Ops · empaqueta los datos de la app de inventario de Isa para migrarlos a Supabase.

Uso:  python3 scripts/importar_isa.py <carpeta_con_las_colecciones> <carpeta_salida> [corte]
La carpeta es lo que devuelve ArtifactData(list, out_dir=...) para las colecciones
productos, movimientos, caja, pagos, revision, nosubir, pendientes, saldos y meta.

Qué hace (así se migró el 2026-12-09):
1. Arma el inventario completo de Isa (conteo base + movimientos) y lo COMPACTA: todo lo anterior
   al corte se resume en un saldo por producto × talla × ubicación; lo posterior va con detalle.
   El corte por omisión es el último conteo del 29/11 (2026-11-30T11:42:00Z). El detalle anterior
   queda en la app de Isa como archivo.
2. Lo cifra con gpg simétrico (AES-256, la clave queda en <salida>/clave.txt) y lo parte en
   trozos base64 de 6.000 caracteres (<salida>/trozo_NN.txt) con su md5.
3. Escribe <salida>/stock_esperado.json para comparar con la vista inv_stock después.

Nunca dejar el paquete en un lugar público (el repo es público): los trozos se insertan en
public.inv_import_chunks (lote, seq, body) por el MCP de Supabase, se verifica el md5 y luego:
  select public.inv_import_isa_compacto(convert_from(extensions.pgp_sym_decrypt_bytea(
    decode(string_agg(body,'' order by seq),'base64'), '<clave>'),'utf8')::jsonb)
  from inv_import_chunks where lote = '<lote>';
  update inv_import_chunks set body = '' where lote = '<lote>';
La importación es idempotente (ext_hash por movimiento): se puede correr de nuevo el día del corte
definitivo y solo agrega lo nuevo, reemplaza lo que Isa editó y anula lo que ella deshizo.
"""
import base64, glob, hashlib, json, os, secrets, subprocess, sys
from collections import defaultdict

CORTE = '2026-11-30T11:42:00Z'


def coleccion(base, nombre):
    out = {}
    for f in sorted(glob.glob(os.path.join(base, nombre, '*.json'))):
        doc_id = os.path.basename(f)[:-5].replace('@', '~')
        out[doc_id] = json.load(open(f, encoding='utf-8'))
    return out


def movimientos_completos(productos, movimientos):
    """Conteo base (en la app de Isa vivía dentro del producto) + cada movimiento con sus líneas."""
    moves = []
    for loc, campo in (('tienda', 'base'), ('bodega', 'bodega')):
        moves.append({'id': f'isa-base-{loc}', 'creado': '2026-10-17T12:00:00Z',
                      'lineas': [{'p': pid, 't': t, 'c': int(c), 'u': loc}
                                 for pid, p in sorted(productos.items())
                                 for t, c in sorted((p.get(campo) or {}).items()) if int(c or 0) != 0]})
    for mid, m in movimientos.items():
        moves.append({'id': mid, 'tipo': m.get('tipo') or 'ajuste', 'ubic': m.get('ubic'),
                      'cambio': bool(m.get('cambio')) or mid.startswith('cambio-'),
                      'fecha': m.get('fecha'), 'creado': m.get('creado'), 'ref': m.get('ref') or '',
                      'nota': m.get('nota') or '', 'pedidos': m.get('pedidos') or [],
                      'lineas': [{'p': l['p'], 't': l['t'], 'c': int(l['c']), 'u': 'bodega' if l.get('u') == 'bodega' else 'tienda'}
                                 for l in m.get('lineas', []) if int(l.get('c') or 0) != 0]})
    return moves


def main(base, salida, corte=CORTE):
    os.makedirs(salida, exist_ok=True)
    productos = coleccion(base, 'productos')
    meta = coleccion(base, 'meta')
    moves = movimientos_completos(productos, coleccion(base, 'movimientos'))

    ids = sorted(productos)
    idx = {pid: i for i, pid in enumerate(ids)}
    prods = [[pid, productos[pid]['nombre'].strip(), productos[pid].get('seccion') or 'TOPS',
              productos[pid].get('orden', 999), productos[pid].get('tallas', []), bool(productos[pid].get('archivado'))]
             for pid in ids]

    saldo, esperado, detalle = defaultdict(int), defaultdict(int), []
    for m in moves:
        for l in m['lineas']:
            esperado[(l['p'], l['t'], l['u'])] += l['c']
        if (m.get('creado') or '') <= corte:
            for l in m['lineas']:
                saldo[(l['p'], l['t'], l['u'])] += l['c']
        else:
            detalle.append([m['id'], m['tipo'], m['ubic'], m['cambio'], m['fecha'], m['creado'], m['ref'], m['nota'],
                            m['pedidos'], [[idx[l['p']], l['t'], l['c'], l['u'][0]] for l in m['lineas']]])
    detalle.sort(key=lambda x: x[5] or '')

    compacto = {
        'corte': corte,
        'productos': prods,
        'saldo': [[idx[p], t, u[0], c] for (p, t, u), c in sorted(saldo.items()) if c != 0],
        'movimientos': detalle,
        'caja': [{'id': k, **v} for k, v in coleccion(base, 'caja').items()],
        'pagos': [{'numero': k, **v} for k, v in coleccion(base, 'pagos').items()],
        'revision': [{'numero': k, **v} for k, v in coleccion(base, 'revision').items()],
        'nosubir': [{'p': v['p'], 'z': v['z'], 'fecha': v.get('fecha')} for v in coleccion(base, 'nosubir').values()],
        'pendientes': [{'id': k, **v} for k, v in coleccion(base, 'pendientes').items()],
        'saldos': [{'id': k, **v} for k, v in coleccion(base, 'saldos').items()],
        'ajustes': {'caja_inicio': (meta.get('caja') or {}).get('inicio'),
                    'revisar_desde': (meta.get('revisar') or {}).get('desde')},
    }
    raw = os.path.join(salida, 'compacto.json')
    json.dump(compacto, open(raw, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    json.dump({f'{p}|{t}|{u}': c for (p, t, u), c in esperado.items() if c != 0},
              open(os.path.join(salida, 'stock_esperado.json'), 'w'), ensure_ascii=False)

    clave = secrets.token_hex(16)
    open(os.path.join(salida, 'clave.txt'), 'w').write(clave)
    gpg = os.path.join(salida, 'paquete.gpg')
    subprocess.run(['gpg', '--batch', '--yes', '--symmetric', '--cipher-algo', 'AES256', '--compress-algo', 'zlib',
                    '--passphrase', clave, '--pinentry-mode', 'loopback', '-o', gpg, raw], check=True)
    b64 = base64.b64encode(open(gpg, 'rb').read()).decode()
    trozos = [b64[i:i + 6000] for i in range(0, len(b64), 6000)]
    for i, t in enumerate(trozos):
        open(os.path.join(salida, f'trozo_{i:02d}.txt'), 'w').write(t)
    os.remove(raw)

    tot = defaultdict(int)
    for (p, t, u), c in esperado.items():
        tot[u] += c
    print(json.dumps({'productos': len(prods), 'saldo': len(compacto['saldo']), 'movimientos': len(detalle),
                      'trozos': len(trozos), 'md5': hashlib.md5(b64.encode()).hexdigest(),
                      'unidades': dict(tot), 'celdas': sum(1 for c in esperado.values() if c != 0)}))


if __name__ == '__main__':
    main(*sys.argv[1:4])
