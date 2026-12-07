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

# уровни 61–160: (эмодзи, ru, uk, en, de) — порядок перемешан один раз фиксированным сидом в main(), менять список = менять раскладки
PICS2 = [
    ("🍥", "Нарутомаки", "Нарутомакі", "Narutomaki", "Narutomaki"), ("🪭", "Веер", "Віяло", "Fan", "Fächer"), ("🥷", "Ниндзя", "Ніндзя", "Ninja", "Ninja"),
    ("⛩️", "Тории", "Торії", "Torii", "Torii"), ("🏯", "Замок", "Замок", "Castle", "Burg"), ("🏮", "Фонарь", "Ліхтар", "Lantern", "Laterne"),
    ("🎏", "Карпы", "Коропи", "Carp kites", "Karpfen"), ("👺", "Тэнгу", "Тенгу", "Tengu", "Tengu"), ("👹", "Óни", "Оні", "Oni", "Oni"),
    ("🍜", "Рамен", "Рамен", "Ramen", "Ramen"), ("🗡️", "Кинжал", "Кинджал", "Dagger", "Dolch"), ("⚔️", "Мечи", "Мечі", "Swords", "Schwerter"),
    ("🐲", "Морда дракона", "Морда дракона", "Dragon face", "Drachenkopf"), ("🦑", "Кальмар", "Кальмар", "Squid", "Tintenfisch"), ("🦀", "Краб", "Краб", "Crab", "Krabbe"),
    ("🦞", "Омар", "Омар", "Lobster", "Hummer"), ("🐍", "Змея", "Змія", "Snake", "Schlange"), ("🦂", "Скорпион", "Скорпіон", "Scorpion", "Skorpion"),
    ("🕷️", "Паук", "Павук", "Spider", "Spinne"), ("🦇", "Летучая мышь", "Кажан", "Bat", "Fledermaus"), ("🧛", "Вампир", "Вампір", "Vampire", "Vampir"),
    ("🧙", "Маг", "Маг", "Wizard", "Zauberer"), ("🪐", "Сатурн", "Сатурн", "Saturn", "Saturn"), ("☄️", "Комета", "Комета", "Comet", "Komet"),
    ("👾", "Пиксельный монстр", "Піксельний монстр", "Pixel monster", "Pixelmonster"), ("🛰️", "Спутник", "Супутник", "Satellite", "Satellit"),
    ("🔭", "Телескоп", "Телескоп", "Telescope", "Teleskop"), ("🏎️", "Болид", "Болід", "Race car", "Rennwagen"), ("🚁", "Вертолёт", "Гелікоптер", "Helicopter", "Hubschrauber"),
    ("✈️", "Самолёт", "Літак", "Plane", "Flugzeug"), ("⛵", "Парусник", "Вітрильник", "Sailboat", "Segelboot"), ("🚂", "Паровоз", "Паротяг", "Steam train", "Dampflok"),
    ("🌮", "Тако", "Тако", "Taco", "Taco"), ("🍟", "Картошка фри", "Картопля фрі", "Fries", "Pommes"), ("🍿", "Попкорн", "Попкорн", "Popcorn", "Popcorn"),
    ("🧁", "Капкейк", "Капкейк", "Cupcake", "Cupcake"), ("🍭", "Леденец", "Льодяник", "Lollipop", "Lutscher"), ("🥑", "Авокадо", "Авокадо", "Avocado", "Avocado"),
    ("🍓", "Клубника", "Полуниця", "Strawberry", "Erdbeere"), ("🍍", "Ананас", "Ананас", "Pineapple", "Ananas"), ("🍇", "Виноград", "Виноград", "Grapes", "Trauben"),
    ("🐺", "Волк", "Вовк", "Wolf", "Wolf"), ("🐯", "Тигр", "Тигр", "Tiger", "Tiger"), ("🦅", "Орёл", "Орел", "Eagle", "Adler"),
    ("🦩", "Фламинго", "Фламінго", "Flamingo", "Flamingo"), ("🦚", "Павлин", "Павич", "Peacock", "Pfau"), ("🦜", "Попугай", "Папуга", "Parrot", "Papagei"),
    ("🐬", "Дельфин", "Дельфін", "Dolphin", "Delfin"), ("🐘", "Слон", "Слон", "Elephant", "Elefant"), ("🦒", "Жираф", "Жираф", "Giraffe", "Giraffe"),
    ("🦓", "Зебра", "Зебра", "Zebra", "Zebra"), ("🦘", "Кенгуру", "Кенгуру", "Kangaroo", "Känguru"), ("🐝", "Пчела", "Бджола", "Bee", "Biene"),
    ("🐞", "Божья коровка", "Сонечко", "Ladybug", "Marienkäfer"), ("🐊", "Крокодил", "Крокодил", "Crocodile", "Krokodil"), ("🦕", "Диплодок", "Диплодок", "Diplodocus", "Diplodocus"),
    ("☯️", "Инь-ян", "Інь-ян", "Yin yang", "Yin und Yang"), ("☮️", "Пацифик", "Пацифік", "Peace", "Peace"), ("⚛️", "Атом", "Атом", "Atom", "Atom"),
    ("🔱", "Трезубец", "Тризубець", "Trident", "Dreizack"), ("⚜️", "Лилия", "Лілія", "Fleur-de-lis", "Lilie"), ("🧿", "Назар", "Назар", "Nazar", "Nazar"),
    ("🪬", "Хамса", "Хамса", "Hamsa", "Hamsa"), ("💣", "Бомба", "Бомба", "Bomb", "Bombe"), ("🔮", "Хрустальный шар", "Кришталева куля", "Crystal ball", "Kristallkugel"),
    ("🎯", "Мишень", "Мішень", "Target", "Zielscheibe"), ("⚓", "Якорь", "Якір", "Anchor", "Anker"), ("🛡️", "Щит", "Щит", "Shield", "Schild"),
    ("🏹", "Лук", "Лук", "Bow", "Bogen"), ("🎭", "Маски", "Маски", "Masks", "Masken"), ("🗽", "Статуя Свободы", "Статуя Свободи", "Statue of Liberty", "Freiheitsstatue"),
    ("🗼", "Башня", "Вежа", "Tower", "Turm"), ("🏛️", "Храм", "Храм", "Temple", "Tempel"), ("🏝️", "Остров", "Острів", "Island", "Insel"),
    ("🎆", "Салют", "Салют", "Fireworks", "Feuerwerk"), ("🌃", "Ночной город", "Нічне місто", "Night city", "Stadt bei Nacht"), ("🌉", "Мост", "Міст", "Bridge", "Brücke"),
    ("🌌", "Галактика", "Галактика", "Galaxy", "Galaxie"), ("🏙️", "Небоскрёбы", "Хмарочоси", "Skyline", "Skyline"), ("🌅", "Рассвет", "Світанок", "Sunrise", "Sonnenaufgang"),
    ("🎢", "Американские горки", "Американські гірки", "Roller coaster", "Achterbahn"), ("🎡", "Колесо обозрения", "Оглядове колесо", "Ferris wheel", "Riesenrad"),
    ("📻", "Радио", "Радіо", "Radio", "Radio"), ("💿", "Диск", "Диск", "Disc", "CD"), ("🎙️", "Студийный микрофон", "Студійний мікрофон", "Studio mic", "Studiomikro"),
    ("🪩", "Диско-шар", "Диско-куля", "Disco ball", "Discokugel"), ("💰", "Мешок денег", "Мішок грошей", "Money bag", "Geldsack"), ("🎲", "Кубик", "Кубик", "Dice", "Würfel"),
    ("🃏", "Джокер", "Джокер", "Joker", "Joker"), ("🇺🇦", "Флаг Украины", "Прапор України", "Flag of Ukraine", "Flagge der Ukraine"),
    ("🇩🇪", "Флаг Германии", "Прапор Німеччини", "Flag of Germany", "Flagge Deutschlands"), ("🇯🇵", "Флаг Японии", "Прапор Японії", "Flag of Japan", "Flagge Japans"),
    ("🇧🇷", "Флаг Бразилии", "Прапор Бразилії", "Flag of Brazil", "Flagge Brasiliens"), ("🦾", "Кибер-рука", "Кібер-рука", "Cyber arm", "Cyberarm"),
    ("🧠", "Мозг", "Мозок", "Brain", "Gehirn"), ("🫀", "Анатомическое сердце", "Анатомічне серце", "Anatomical heart", "Anatomisches Herz"),
    ("🪼", "Медуза", "Медуза", "Jellyfish", "Qualle"), ("🐦‍🔥", "Феникс", "Фенікс", "Phoenix", "Phönix"), ("🌪️", "Торнадо", "Торнадо", "Tornado", "Tornado"),
    ("🐆", "Леопард", "Леопард", "Leopard", "Leopard"),
]
N = len(PICS)  # первые 60 уровней — размеры по старой формуле, их раскладки не меняем
N2 = len(PICS2)
SIZE_MIN, SIZE_MAX = 24, 96  # крупные запутанные узоры: уровень 1 ≈ 24 клетки, последний ≈ 96


# картины и фото из общественного достояния (источники и авторы — tools/arrows_src/CREDITS.md)
# (файл, эмодзи-метка, ru, uk, en, de)
PHOTOS = [
    ("wave.jpg", "🌊", "Большая волна", "Велика хвиля", "The Great Wave", "Die große Welle"),
    ("mona.jpg", "🖼️", "Мона Лиза", "Мона Ліза", "Mona Lisa", "Mona Lisa"),
    ("bluemarble.jpg", "🌍", "Земля из космоса", "Земля з космосу", "Blue Marble", "Blaue Murmel"),
    ("scream.jpg", "😱", "Крик", "Крик", "The Scream", "Der Schrei"),
    ("redfuji.jpg", "🗻", "Красная Фудзи", "Червона Фудзі", "Red Fuji", "Roter Fuji"),
    ("starry.jpg", "🌌", "Звёздная ночь", "Зоряна ніч", "The Starry Night", "Sternennacht"),
    ("saturn.jpg", "🪐", "Сатурн (снимок NASA)", "Сатурн (знімок NASA)", "Saturn (NASA photo)", "Saturn (NASA-Foto)"),
    ("vangogh.jpg", "🎨", "Ван Гог", "Ван Гог", "Van Gogh", "Van Gogh"),
]
SRC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "arrows_src")


def photo_colors(pal, used):
    """Цвета зон фото: яркость по рангу (тёмное темнее, светлое светлее, но всё читается на тёмном фоне), оттенок свой, насыщенность выше."""
    def lum(v):
        r, g, b = pal[v * 3:v * 3 + 3]
        return 0.299 * r + 0.587 * g + 0.114 * b
    order = sorted(used, key=lum)
    out = {}
    for rank, v in enumerate(order):
        r, g, b = (c / 255 for c in pal[v * 3:v * 3 + 3])
        h, s, _ = colorsys.rgb_to_hsv(r, g, b)
        f = rank / max(1, len(order) - 1)
        vv = 0.55 + 0.45 * f
        if s < 0.15:
            h, ss = 0.62, 0.10 + 0.25 * (1 - f)
        else:
            ss = min(1, s * 1.5 + 0.25)
        rr, gg, bb = colorsys.hsv_to_rgb(h, ss, vv)
        out[v] = "#%02x%02x%02x" % (round(rr * 255), round(gg * 255), round(bb * 255))
    return out


def bake_photo(path, n, k=6, min_island=12):
    """Фото → зоны: медианный фильтр, уменьшение до n клеток по длинной стороне, k цветов, сглаживание, мелкие острова — в соседнюю зону,
    фон (цвет больше половины рамки) убирается."""
    from collections import Counter, deque
    from PIL import ImageFilter
    im = Image.open(path).convert("RGB").filter(ImageFilter.MedianFilter(3))
    s = n / max(im.size)
    W, H = max(8, round(im.width * s)), max(8, round(im.height * s))
    q = im.resize((W, H), Image.LANCZOS).quantize(colors=k, method=Image.Quantize.MEDIANCUT, kmeans=3)
    pal = q.getpalette()[:k * 3]
    z = [[q.getpixel((x, y)) for x in range(W)] for y in range(H)]
    for _ in range(2):
        nz = [r[:] for r in z]
        for y in range(H):
            for x in range(W):
                c = Counter(z[yy][xx] for yy in range(max(0, y - 1), min(H, y + 2)) for xx in range(max(0, x - 1), min(W, x + 2)))
                v, cnt = c.most_common(1)[0]
                if cnt >= 5:
                    nz[y][x] = v
        z = nz
    for _ in range(3):
        seen = [[False] * W for _ in range(H)]
        for y in range(H):
            for x in range(W):
                if seen[y][x]:
                    continue
                v = z[y][x]
                comp, dq, nb = [], deque([(x, y)]), Counter()
                seen[y][x] = True
                while dq:
                    cx, cy = dq.popleft()
                    comp.append((cx, cy))
                    for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                        nx, ny = cx + dx, cy + dy
                        if 0 <= nx < W and 0 <= ny < H:
                            if z[ny][nx] == v and not seen[ny][nx]:
                                seen[ny][nx] = True
                                dq.append((nx, ny))
                            elif z[ny][nx] != v:
                                nb[z[ny][nx]] += 1
                if len(comp) < min_island and nb:
                    t = nb.most_common(1)[0][0]
                    for cx, cy in comp:
                        z[cy][cx] = t
    border = Counter([z[0][x] for x in range(W)] + [z[H - 1][x] for x in range(W)] + [z[y][0] for y in range(H)] + [z[y][W - 1] for y in range(H)])
    bg, bn = border.most_common(1)[0]
    if bn < 0.5 * sum(border.values()):
        bg = None
    used = sorted({v for r in z for v in r if v != bg})
    cols = photo_colors(pal, used)
    idx = {v: i for i, v in enumerate(used)}
    rows = ["".join("." if v == bg else str(idx[v]) for v in r) for r in z]
    return {"w": W, "h": H, "pal": [cols[v] for v in used], "z": rows, "cells": sum(len(r) - r.count(".") for r in rows)}


def size_for(i):
    if i < N:
        return round(SIZE_MIN + (SIZE_MAX - SIZE_MIN) * (i / (N - 1)) ** 1.15)
    # 61–160: от 96 до 128 клеток — крупнее и запутаннее
    return round(SIZE_MAX + (128 - SIZE_MAX) * ((i - N) / max(1, N2 + len(PHOTOS) - 1)))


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
    import random
    rest = PICS2[:]
    random.Random(2026).shuffle(rest)
    items = [("emoji",) + p for p in PICS + rest]
    for k, ph in enumerate(PHOTOS):  # картины — каждые 12 уровней, начиная с 65-го
        items.insert(N + 4 + k * 12, ("photo",) + ph)
    for i, (kind, *rest_) in enumerate(items):
        if kind == "photo":
            fn, ch, ru, uk, en, de = rest_
            lv = bake_photo(os.path.join(SRC, fn), size_for(i))
            lv["photo"] = 1
        else:
            ch, ru, uk, en, de = rest_
            lv = bake(ch, size_for(i), font)
        lv.update({"e": ch, "n": {"ru": ru, "uk": uk, "en": en, "de": de}})
        levels.append(lv)
        print(f"{i + 1:2} {ch} {lv['w']}x{lv['h']} cells={lv['cells']} colors={len(lv['pal'])}")
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump({"v": 1, "source": "Noto Color Emoji (Google), OFL 1.1 / Apache 2.0; public-domain artworks and NASA photos (tools/arrows_src/CREDITS.md)", "levels": levels}, f, ensure_ascii=False, separators=(",", ":"))
    print("→", OUT, os.path.getsize(OUT), "bytes")


if __name__ == "__main__":
    main()
