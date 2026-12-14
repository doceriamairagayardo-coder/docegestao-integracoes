#!/usr/bin/env python3
"""Gera public/gestao/index.html a partir do HTML do artefato do Claude.

Uso: python3 ferramentas/gerar_gestao.py CAMINHO/DO/index.html-do-artefato

Coloca o Supabase e a camada plataforma.js antes do código do sistema e troca
os textos que falam de "compartilhar no Claude" pelos do login próprio.
"""
import sys, pathlib

SUPABASE_JS = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/dist/umd/supabase.js'

TROCAS = [
    ('<script src="https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js"></script>',
     f'<script src="{SUPABASE_JS}"></script>\n<script src="/gestao/plataforma.js"></script>\n'
     '<script src="https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js"></script>'),
    ("Compartilhe o DoceGestão no Claude convidando a pessoa pelo e-mail como Editor (pode ser conta gratuita). Ela abre e toca em Pedir acesso.",
     "Mande o endereço do DoceGestão para a pessoa. Ela toca em Criar conta, usa o e-mail dela e depois toca em Pedir acesso."),
    ("<li>No Claude, use o botão <b>Compartilhar</b> deste DoceGestão e convide a pessoa pelo e-mail como <b>Editor</b> (a conta dela pode ser gratuita). Se aparecer a opção Colaborador, ela também serve.</li><li>Ela abre o DoceGestão e toca em <b>Pedir acesso</b>.</li>",
     "<li>Mande para a pessoa o endereço do DoceGestão. Ela toca em <b>Criar conta</b>, usa o e-mail dela e confirma pelo link que chega no e-mail.</li><li>Ela entra e toca em <b>Pedir acesso</b>.</li>"),
    ("Entre na sua conta do Claude para pedir acesso.", "Entre na sua conta para pedir acesso."),
    ("Não foi possível pedir acesso. Peça ao administrador para compartilhar o DoceGestão com você como Editor.",
     "Não foi possível pedir acesso. Confira a internet e tente de novo."),
    # Cardápio de delivery (public/delivery): catálogo pode ser ligado no site e o pedido ganha marcador próprio.
    ("const USOS_CAT=[['caixa','Caixa'],['mesa','Mesa'],['encomendas','Encomendas / Orçamentos']];",
     "const USOS_CAT=[['caixa','Caixa'],['mesa','Mesa'],['encomendas','Encomendas / Orçamentos'],['delivery','Delivery (cardápio do site)']];"),
    ("['keeta','Keeta','#ffd100','#1f1416']];",
     "['keeta','Keeta','#ffd100','#1f1416'],['delivery','Delivery','#545447','#fff']];"),
]


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    s = pathlib.Path(sys.argv[1]).read_text(encoding='utf-8')
    for velho, novo in TROCAS:
        n = s.count(velho)
        if n != 1:
            sys.exit(f'Trecho encontrado {n} vezes (esperado 1): {velho[:70]}...')
        s = s.replace(velho, novo)
    destino = pathlib.Path(__file__).resolve().parent.parent / 'public' / 'gestao' / 'index.html'
    destino.write_text(s, encoding='utf-8')
    print(f'Gerado {destino} ({len(s):,} bytes)')


if __name__ == '__main__':
    main()
