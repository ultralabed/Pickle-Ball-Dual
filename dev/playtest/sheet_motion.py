import sys, glob, os
from PIL import Image, ImageDraw
d = sys.argv[1]
names = sorted({os.path.basename(f).rsplit('_', 1)[0] for f in glob.glob(d + '/*_[0-9][0-9].png')})
for n in names:
    fs = sorted(glob.glob(f'{d}/{n}_[0-9][0-9].png'))
    W, H = 300, 240
    ims = [Image.open(f).convert('RGB').resize((W, H)) for f in fs]
    cols = 4; rows = (len(ims) + cols - 1) // cols
    sh = Image.new('RGB', (cols * W, rows * H)); dr = ImageDraw.Draw(sh)
    for i, im in enumerate(ims):
        sh.paste(im, ((i % cols) * W, (i // cols) * H)); dr.text(((i % cols) * W + 5, (i // cols) * H + 4), f'{n} {i}', fill=(255, 255, 0))
    sh.save(f'{d}/sheet_{n}.png'); print(n)
