from PIL import Image,ImageDraw
import random,base64,json

def image(w,h,background): 
 im=Image.new('RGB',(w,h),background); return im,ImageDraw.Draw(im)
def rect(d,x,y,w,h,c): d.rectangle((x,y,x+w-1,y+h-1),fill=c)
def poly(d,pts,c):d.polygon(pts,fill=c)
def stars(d,w,h,seed):
 r=random.Random(seed)
 for i in range(65):
  x=r.randrange(w);y=r.randrange(2,h)
  c=r.choice(['#554586','#8d6ed3','#e5bbff','#65e8ee','#ffed95'])
  rect(d,x,y,1 if i%7 else 2,1,c)
def terrain(d,w,h):
 for row in [h-16,h-9,h-2]:
  rect(d,0,row,w,1,'#4e367e')
 for x in range(-w,w*2,22): d.line((w//2 + (x-w//2)//4,h-23,x,h),fill='#4e367e')
def portal():
 w,h=180,104; im,d=image(w,h,'#201744'); stars(d,w,61,6)
 # skyline silhouettes and mountains with graduated geometric jagged peaks
 for x,y,ww,hh in [(2,42,18,26),(18,35,22,32),(39,48,13,22),(55,32,14,39),(122,28,12,43),(137,44,21,27),(158,34,18,37)]:
  rect(d,x,y,ww,hh,'#32225a');rect(d,x+1,y+1,ww-2,2,'#483277')
  for xx in range(x+3,x+ww-1,5):
   for yy in range(y+5,y+hh-2,6):
    if (xx+yy)%4:rect(d,xx,yy,2,2,'#9752ad' if (xx+yy)%3 else '#49cbd2')
 poly(d,[(0,65),(18,48),(36,66),(54,50),(74,71),(84,57),(106,74),(136,54),(160,67),(180,42),(180,83),(0,83)],'#4d2e80')
 rect(d,0,76,180,28,'#261c50');terrain(d,w,h)
 # gateway as chunky pixel outline with highlighted step edges
 poly(d,[(55,77),(55,30),(64,30),(64,20),(76,20),(76,14),(113,14),(113,20),(126,20),(126,30),(135,30),(135,77)],'#17122f')
 poly(d,[(60,75),(60,32),(70,32),(70,23),(82,23),(82,18),(109,18),(109,23),(121,23),(121,32),(130,32),(130,75)],'#57359c')
 poly(d,[(65,75),(65,35),(75,35),(75,27),(86,27),(86,22),(105,22),(105,27),(116,27),(116,35),(125,35),(125,75)],'#ff4cb4')
 poly(d,[(69,75),(69,38),(79,38),(79,31),(89,31),(89,26),(102,26),(102,31),(112,31),(112,38),(121,38),(121,75)],'#73f5e1')
 poly(d,[(74,74),(74,41),(83,41),(83,35),(91,35),(91,30),(100,30),(100,35),(108,35),(108,41),(116,41),(116,74)],'#192a63')
 # portal interior horizontal waves and pixels
 for y,x,c in [(43,82,'#4381d4'),(48,80,'#695fed'),(53,76,'#3fd8d9'),(58,84,'#976aff'),(63,77,'#61e4df'),(68,79,'#ad66f1')]:
  rect(d,x,y,112-x,2,c)
 rect(d,62,74,67,4,'#ffec82');rect(d,53,78,87,5,'#4d327f');rect(d,49,83,94,4,'#7047af');rect(d,64,78,63,2,'#1cf3db')
 # foreground tiny robot adventurer, original pixel sprite
 for x,y,ww,hh,c in [(26,57,14,3,'#77f0e2'),(23,60,20,13,'#6b58c2'),(25,60,16,2,'#a38aff'),(27,63,12,7,'#17152e'),(28,64,3,4,'#6ff6d9'),(35,64,3,4,'#6ff6d9'),(24,73,18,9,'#7c5ee7'),(27,75,12,3,'#ffd56d'),(25,82,6,6,'#a89bf4'),(35,82,6,6,'#a89bf4'),(19,74,5,8,'#ff68b3'),(42,74,5,8,'#ff68b3')]:rect(d,x,y,ww,hh,c)
 # pixel floating token and guiding sparkle
 for x,y in [(15,22),(149,17),(151,64)]:
  rect(d,x,y+3,9,3,'#ffd66f');rect(d,x+3,y,3,9,'#ffd66f');rect(d,x+4,y+4,1,1,'#fff5cd')
 # decorative bright pixel strips and moon
 rect(d,145,4,19,3,'#f264ac');rect(d,148,1,13,27,'#f264ac')
 for y in range(12,28,4):rect(d,145,y,19,1,'#201744')
 return im
def cover(kind,base,accent,alt):
 w,h=96,62;im,d=image(w,h,base);stars(d,w,40,9+len(kind))
 for j in range(5):rect(d,0,42+j*4,w,1,alt)
 if kind=='tank':
  for x,y in [(6,16),(70,17),(13,42),(74,44)]:
   rect(d,x,y,17,7,'#514f65');rect(d,x,y+2,17,1,'#858491')
   for k in range(1,16,5):rect(d,x+k,y,1,7,base)
  rect(d,30,26,34,21,'#35424d');rect(d,33,23,28,24,accent);rect(d,39,26,16,15,'#58a676');rect(d,46,12,5,23,accent);rect(d,29,25,5,22,'#202a3a');rect(d,62,25,5,22,'#202a3a');rect(d,39,28,5,3,'#e1f3a5')
 elif kind=='space':
  for x,y in [(15,13),(43,7),(73,16)]:
   rect(d,x,y,14,3,'#ed5aa4');rect(d,x+3,y-3,8,7,'#ee91bc');rect(d,x+2,y+5,3,3,'#ffe185');rect(d,x+9,y+5,3,3,'#ffe185')
  poly(d,[(48,28),(51,33),(51,39),(61,48),(54,48),(54,52),(42,52),(42,48),(35,48),(45,39),(45,33)],accent)
  rect(d,46,38,5,7,'#f4fcfe');rect(d,46,52,5,8,'#fa6fc1');rect(d,47,19,2,7,'#fce784')
 elif kind=='blocks':
  for shape,x,y,c in [([(0,0),(1,0),(1,1),(2,1)],12,9,'#ff63ac'), ([(0,0),(0,1),(0,2),(1,2)],62,6,'#63e8ff'), ([(0,0),(1,0),(2,0),(1,1)],39,33,'#f7d96c'), ([(0,0),(1,0),(0,1),(1,1)],13,42,'#9b80fb'), ([(0,0),(0,1),(1,1),(2,1)],64,38,'#71e6a3')]:
   for a,b in shape:rect(d,x+a*8,y+b*8,7,7,c);rect(d,x+a*8,y+b*8,7,1,'#ddd4ff')
 elif kind=='pong':
  rect(d,11,15,4,25,accent);rect(d,82,31,4,24,'#ed68ac')
  for y in range(4,58,8):rect(d,47,y,2,4,alt)
  rect(d,56,31,5,5,'#fff5ce')
  for x,y in [(21,48),(73,17)]:rect(d,x,y,3,3,alt)
 elif kind=='snake':
  for x,y in [(12,26),(20,26),(28,26),(28,34),(28,42),(36,42),(44,42),(52,42),(52,34),(52,26),(60,26),(68,26)]:
   rect(d,x,y,7,7,accent);rect(d,x,y,7,1,'#d7fdb9')
  rect(d,71,27,2,2,base);rect(d,80,13,5,5,'#ff71a5');rect(d,81,12,2,2,'#fce67f')
 else:
  for row,c in enumerate(['#ff72aa','#ffd77e','#97eeb8','#9ab0ff']):
   for i in range(7):rect(d,8+i*12,7+row*6,10,5,c)
  rect(d,37,52,22,3,accent);rect(d,53,36,4,4,'#feefce')
 return im
art={'hero':portal()}
for key,kind,b,a,c in [('tank','tank','#24354a','#a7e174','#597485'),('space','space','#2d2058','#66f3e7','#67488f'),('blocks','blocks','#211d49','#ff72b1','#4c4281'),('pong','pong','#15384c','#88f5e5','#315d72'),('snake','snake','#233e45','#c3f77e','#42536e'),('breakout','breakout','#39275b','#94f3e9','#5c4187')]:art[key]=cover(kind,b,a,c)
import io
out={}
for k,im in art.items():
 b=io.BytesIO();im.save(b,format='PNG',optimize=True);out[k]='data:image/png;base64,'+base64.b64encode(b.getvalue()).decode()
print(json.dumps(out))
