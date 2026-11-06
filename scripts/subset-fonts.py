"""Builds the trimmed, self-hosted display font used by the site.

Archivo (SIL Open Font License 1.1, see src/fonts/OFL.txt) is limited to the axis
ranges the design uses (width 100-125, weight 300-700) and subset to Latin text,
which cuts the file to roughly half of the stock variable font.

Usage: python3 scripts/subset-fonts.py   (requires: pip install fonttools brotli)
"""
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

SRC = "node_modules/@fontsource-variable/archivo/files/archivo-latin-wdth-normal.woff2"
OUT = "src/fonts/archivo-var.woff2"
TEXT = "".join(chr(c) for c in range(0x20, 0x7F)) + "\u00a0’‘“”—–→←↗↓·©@…×éèàçüöä"

font = TTFont(SRC)
font = instancer.instantiateVariableFont(font, {"wdth": (100, 125), "wght": (300, 700)})
opts = subset.Options()
opts.flavor = "woff2"
opts.layout_features = ["kern", "liga", "calt", "tnum", "case"]
opts.name_IDs = ["*"]
sub = subset.Subsetter(opts)
sub.populate(text=TEXT)
sub.subset(font)
font.flavor = "woff2"
font.save(OUT)
print(OUT)
