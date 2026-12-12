#!/usr/bin/env python3
"""يزيل رابطة «ت + ى» من خط IBM Plex Sans Arabic.

الخط الرسمي (نفس ملف Google Fonts بالبايت) فيه قاعدة `rlig` بتحوّل «ت» المتصلة + «ى»
إلى الـligature U+FC74 «ARABIC LIGATURE TEH WITH ALEF MAKSURA FINAL FORM»، ورسمها
بيطلع بشكل «ق» — فكلمة «حتى» بتظهر «حق» عند الزائر، و«على» و«مستشفى» بيظهروا صح لأنهم
مش داخلين في نفس القاعدة.

السكربت بيشيل القاعدة دي وحدها (lookup type 4 في GSUB) وبيسيب كل الباقي كما هو،
ومنها رابطة لام-ألف الإلزامية (لا -> U+FEFB). شغّله مرة واحدة على كل أوزان الخط:

    python3 scripts/ops/fix-plex-yaa-ligature.py app/v3/fonts/plex-arabic-*.woff2

يحتاج fonttools مع brotli:  pip install fonttools brotli
اختبارات app/v3/fonts.test.js بتثبّت بصمة الملفات الناتجة، فأي رجوع لملف Google Fonts
الأصلي هيفشل الاختبار.
"""
import sys

from fontTools.ttLib import TTFont

TARGET_LIGATURE = 'uniFC74'


def remove_ligature(path: str, target: str = TARGET_LIGATURE) -> int:
    font = TTFont(path)
    gsub = font['GSUB'].table
    removed = 0
    for lookup in gsub.LookupList.Lookup:
        if lookup.LookupType != 4:
            continue
        for subtable in lookup.SubTable:
            ligatures = getattr(subtable, 'ligatures', None)
            if not ligatures:
                continue
            for first in list(ligatures.keys()):
                kept = [lig for lig in ligatures[first] if lig.LigGlyph != target]
                removed += len(ligatures[first]) - len(kept)
                if kept:
                    ligatures[first] = kept
                else:
                    del ligatures[first]
    font.flavor = 'woff2'
    font.save(path)
    return removed


if __name__ == '__main__':
    if len(sys.argv) < 2:
        print(__doc__)
        raise SystemExit(2)
    for font_path in sys.argv[1:]:
        count = remove_ligature(font_path)
        print(f'{font_path}: removed {count} rule(s)')
