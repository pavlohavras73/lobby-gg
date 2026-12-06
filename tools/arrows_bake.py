"""tools/arrows_bake.py — запекает картинки уровней «Стрелок» из эмодзи Noto Color Emoji (Google, лицензия OFL 1.1 / Apache 2.0)
в static/arrows/levels.json: размер сетки, неоновая палитра (≤6 цветов), зоны цвета по клеткам.
Запуск: uv run --with pillow python tools/arrows_bake.py [путь к NotoColorEmoji.ttf]
"""
import colorsys
import json
import os
import sys

from PIL import Image, ImageDraw, ImageFont

FONT = sys.argv[1] if len(sys.argv) > 1 else "/usr/share/fonts/noto/NotoColorEmoji.ttf"
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "static", "arrows", "levels.json")

# (эмодзи, ru, uk, en, de) — от простых силуэтов к сложным
PICS = [
    ("⭐", "Звезда", "Зірка", "Star", "Stern"), ("❤️", "Сердце", "Серце", "Heart", "Herz"), ("🍒", "Вишня", "Вишня", "Cherries", "Kirschen"),
    ("🎈", "Шарик", "Кулька", "Balloon", "Ballon"), ("🍉", "Арбуз", "Кавун", "Watermelon", "Melone"), ("🔥", "Огонь", "Вогонь", "Fire", "Feuer"),
    ("💎", "Алмаз", "Діамант", "Diamond", "Diamant"), ("⚡", "Молния", "Блискавка", "Bolt", "Blitz"), ("🍄", "Гриб", "Гриб", "Mushroom", "Pilz"),
    ("👻", "Призрак", "Привид", "Ghost", "Geist"), ("🍩", "Пончик", "Пончик", "Donut", "Donut"), ("🌙", "Луна", "Місяць", "Moon", "Mond"),
    ("🧢", "Кепка", "Кепка", "Cap", "Cap"), ("👟", "Кроссовок", "Кросівок", "Sneaker", "Sneaker"), ("💀", "Череп", "Череп", "Skull", "Totenkopf"),
    ("👑", "Корона", "Корона", "Crown", "Krone"), ("🍕", "Пицца", "Піца", "Pizza", "Pizza"), ("🎧", "Наушники", "Навушники", "Headphones", "Kopfhörer"),
    ("🏀", "Мяч", "М'яч", "Basketball", "Basketball"), ("🚀", "Ракета", "Ракета", "Rocket", "Rakete"), ("🎮", "Геймпад", "Геймпад", "Gamepad", "Gamepad"),
    ("🕶️", "Очки", "Окуляри", "Shades", "Sonnenbrille"), ("🎤", "Микрофон", "Мікрофон", "Mic", "Mikro"), ("🛹", "Скейт", "Скейт", "Skateboard", "Skateboard"),
    ("🌵", "Кактус", "Кактус", "Cactus", "Kaktus"), ("🍔", "Бургер", "Бургер", "Burger", "Burger"), ("👽", "Пришелец", "Прибулець", "Alien", "Alien"),
    ("🐱", "Кот", "Кіт", "Cat", "Katze"), ("🦊", "Лис", "Лис", "Fox", "Fuchs"), ("🐸", "Лягушка", "Жаба", "Frog", "Frosch"),
    ("🍦", "Мороженое", "Морозиво", "Ice cream", "Eis"), ("🌈", "Радуга", "Веселка", "Rainbow", "Regenbogen"), ("🎸", "Гитара", "Гітара", "Guitar", "Gitarre"),
    ("🤖", "Робот", "Робот", "Robot", "Roboter"), ("🍋", "Лимон", "Лимон", "Lemon", "Zitrone"), ("🛸", "НЛО", "НЛО", "UFO", "UFO"),
    ("🦈", "Акула", "Акула", "Shark", "Hai"), ("🐙", "Осьминог", "Восьминіг", "Octopus", "Krake"), ("🎨", "Палитра", "Палітра", "Palette", "Palette"),
    ("🏆", "Кубок", "Кубок", "Trophy", "Pokal"), ("🌊", "Волна", "Хвиля", "Wave", "Welle"), ("🦄", "Единорог", "Єдиноріг", "Unicorn", "Einhorn"),
    ("🐼", "Панда", "Панда", "Panda", "Panda"), ("🌋", "Вулкан", "Вулкан", "Volcano", "Vulkan"), ("🦋", "Бабочка", "Метелик", "Butterfly", "Schmetterling"),
    ("🐉", "Дракон", "Дракон", "Dragon", "Drache"), ("🏍️", "Мотоцикл", "Мотоцикл", "Motorbike", "Motorrad"), ("🦖", "Динозавр", "Динозавр", "Dino", "Dino"),
    ("🍣", "Суши", "Суші", "Sushi", "Sushi"), ("🧃", "Сок", "Сік", "Juice box", "Saftbox"), ("🐢", "Черепаха", "Черепаха", "Turtle", "Schildkröte"),
    ("🎁", "Подарок", "Подарунок", "Gift", "Geschenk"), ("🌸", "Сакура", "Сакура", "Blossom", "Blüte"), ("🦁", "Лев", "Лев", "Lion", "Löwe"),
    ("🚗", "Машина", "Машина", "Car", "Auto"), ("🐧", "Пингвин", "Пінгвін", "Penguin", "Pinguin"), ("🎃", "Тыква", "Гарбуз", "Pumpkin", "Kürbis"),
    ("🦉", "Сова", "Сова", "Owl", "Eule"), ("🐳", "Кит", "Кит", "Whale", "Wal"), ("🗿", "Моаи", "Моаї", "Moai", "Moai"),
]
N = len(PICS)
SIZE_MIN, SIZE_MAX = 24, 96  # крупные запутанные узоры: уровень 1 ≈ 24 клетки, последний ≈ 96


def size_for(i):
    return round(SIZE_MIN + (SIZE_MAX - SIZE_MIN) * (i / (N - 1)) ** 1.15)


def neon(rgb):
    r, g, b = (c / 255 for c in rgb)
    h, s, v = colorsys.rgb_to_hsv(r, g, b)
    if s < 0.18:  # серые и чёрные — в холодный светлый, чтобы читались на тёмном фоне
        v = 0.42 + v * 0.5
        r, g, b = colorsys.hsv_to_rgb(0.72, 0.18, v)
    else:
        r, g, b = colorsys.hsv_to_rgb(h, min(1, s * 1.15 + 0.1), max(0.72, min(1, v * 1.15)))
    return "#%02x%02x%02x" % (round(r * 255), round(g * 255), round(b * 255))


def dist(a, b):
    a = [int(a[i:i + 2], 16) for i in (1, 3, 5)]
    b = [int(b[i:i + 2], 16) for i in (1, 3, 5)]
    return sum((x - y) ** 2 for x, y in zip(a, b)) ** 0.5


def bake(ch, n, font):
    im = Image.new("RGBA", (160, 160), (0, 0, 0, 0))
    ImageDraw.Draw(im).text((8, 8), ch, font=font, embedded_color=True)
    im = im.crop(im.getbbox())
    w, h = im.size
    s = n / max(w, h)
    gw, gh = max(3, round(w * s)), max(3, round(h * s))
    small = im.resize((gw, gh), Image.BOX)
    alpha = [[small.getpixel((x, y))[3] > 110 for x in range(gw)] for y in range(gh)]
    # квантуем ТОЛЬКО непрозрачные клетки (фон не должен занимать цвет палитры)
    opaque = [(x, y) for y in range(gh) for x in range(gw) if alpha[y][x]]
    strip = Image.new("RGB", (len(opaque), 1))
    for i, (x, y) in enumerate(opaque):
        strip.putpixel((i, 0), small.getpixel((x, y))[:3])
    q = strip.quantize(colors=6, method=Image.Quantize.MEDIANCUT)
    raw_pal = q.getpalette()[: 6 * 3]
    pal = [neon(tuple(raw_pal[i * 3:i * 3 + 3])) for i in range(6)]
    zones = [[-1] * gw for _ in range(gh)]
    for i, (x, y) in enumerate(opaque):
        zones[y][x] = q.getpixel((i, 0))
    # слить почти одинаковые цвета палитры после неонизации
    remap = list(range(6))
    for i in range(6):
        for j in range(i):
            if remap[j] == j and dist(pal[i], pal[j]) < 46:
                remap[i] = j
                break
    zones = [[remap[z] if z >= 0 else -1 for z in row] for row in zones]
    # сглаживание: одиночные клетки зоны отдаём большинству соседей (меньше «точек»)
    for _ in range(2):
        nz = [row[:] for row in zones]
        for y in range(gh):
            for x in range(gw):
                z = zones[y][x]
                if z < 0:
                    continue
                nb = [zones[y + dy][x + dx] for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))
                      if 0 <= x + dx < gw and 0 <= y + dy < gh and zones[y + dy][x + dx] >= 0]
                if nb and nb.count(z) == 0:
                    nz[y][x] = max(set(nb), key=nb.count)
        zones = nz
    used = sorted({z for row in zones for z in row if z >= 0})
    idx = {z: i for i, z in enumerate(used)}
    rows = ["".join("." if z < 0 else str(idx[z]) for z in row) for row in zones]
    return {"w": gw, "h": gh, "pal": [pal[z] for z in used], "z": rows, "cells": sum(len(r) - r.count(".") for r in rows)}


def main():
    font = ImageFont.truetype(FONT, 109)
    levels = []
    for i, (ch, ru, uk, en, de) in enumerate(PICS):
        lv = bake(ch, size_for(i), font)
        lv.update({"e": ch, "n": {"ru": ru, "uk": uk, "en": en, "de": de}})
        levels.append(lv)
        print(f"{i + 1:2} {ch} {lv['w']}x{lv['h']} cells={lv['cells']} colors={len(lv['pal'])}")
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump({"v": 1, "source": "Noto Color Emoji (Google), OFL 1.1 / Apache 2.0", "levels": levels}, f, ensure_ascii=False, separators=(",", ":"))
    print("→", OUT, os.path.getsize(OUT), "bytes")


if __name__ == "__main__":
    main()
