# Montage frames: python3 dev/playtest/sheet2.py out.png cols w h file...
import sys
from PIL import Image, ImageDraw
out, cols, w, h = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4])
fs = sys.argv[5:]
rows = (len(fs) + cols - 1) // cols
sheet = Image.new('RGB', (cols * w, rows * h))
d = ImageDraw.Draw(sheet)
for i, f in enumerate(fs):
    im = Image.open(f).convert('RGB').resize((w, h))
    sheet.paste(im, ((i % cols) * w, (i // cols) * h))
    d.text(((i % cols) * w + 6, (i // cols) * h + 4), f.split('/')[-1][:-4], fill=(255, 255, 0))
sheet.save(out)
