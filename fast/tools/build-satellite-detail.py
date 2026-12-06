# Rebuild assets/terrain/satellite-detail-v2-*.jpg: registered to satellite-single-pass-v1.jpg,
# colour from v1, fine structure from the 4000x3855 Drive source (/tmp/sat/source.jpg).
# Usage: python3 build-satellite-detail.py 1.15 3.0
import numpy as np, json, sys
from PIL import Image
from scipy import ndimage
Image.MAX_IMAGE_PIXELS=None
H_W,H_H=1278,1231
srcI=Image.open('/tmp/sat/source.jpg').convert('RGB')
har=np.asarray(Image.open('/home/user/fastwork/assets/terrain/satellite-single-pass-v1.jpg').convert('RGB'),np.float32)/255
OW=4000;OH=round(OW*H_H/H_W)
s_small=np.asarray(srcI.convert('L').resize((H_W,H_H),Image.LANCZOS),np.float32)
h_small=har.mean(2)*255
hp=lambda x:x-ndimage.gaussian_filter(x,6)
a,b=hp(s_small),hp(h_small)
T=128;S=48
ys=list(range(0,H_H-T,S));xs=list(range(0,H_W-T,S))
dx=np.zeros((len(ys),len(xs)));dy=np.zeros_like(dx);cf=np.zeros_like(dx)
win=np.outer(np.hanning(T),np.hanning(T))
for i,ty in enumerate(ys):
  for j,tx in enumerate(xs):
    A=a[ty:ty+T,tx:tx+T]*win;B=b[ty:ty+T,tx:tx+T]*win
    F=np.fft.fft2(B)*np.conj(np.fft.fft2(A));r=np.fft.fftshift(np.fft.ifft2(F/(abs(F)+1e-9)).real)
    y,x=np.unravel_index(r.argmax(),r.shape)
    # subpixel parabola
    def sub(m,c,p):return 0.5*(m-p)/(m-2*c+p) if (m-2*c+p)!=0 else 0
    oy=sub(r[(y-1)%T,x],r[y,x],r[(y+1)%T,x]);ox=sub(r[y,(x-1)%T],r[y,x],r[y,(x+1)%T])
    dy[i,j]=y+oy-T//2;dx[i,j]=x+ox-T//2;cf[i,j]=r.max()
# robust: replace low-confidence/outliers by median-filtered
med=lambda z:ndimage.median_filter(z,5)
for z in (dx,dy):
  m=med(z);bad=(cf<0.06)|(abs(z-m)>1.5);z[bad]=m[bad]
dx=ndimage.gaussian_filter(dx,1.2);dy=ndimage.gaussian_filter(dy,1.2)
print('shift range x',dx.min(),dx.max(),'y',dy.min(),dy.max(),'lowconf',(cf<0.06).mean())
# displacement field: harmonized(p) ~ source(p - d)  (d = shift of features from source to harmonized)
gy=(np.array(ys)+T/2);gx=(np.array(xs)+T/2)
# build full-res field in output pixels
oy,ox=np.mgrid[0:OH,0:OW].astype(np.float32)
hy=oy*(H_H/OH);hx=ox*(H_W/OW)   # harmonized-pixel coords
iy=np.interp(hy.ravel(),gy,np.arange(len(gy))).reshape(hy.shape);ix=np.interp(hx.ravel(),gx,np.arange(len(gx))).reshape(hx.shape)
DX=ndimage.map_coordinates(dx,[iy,ix],order=1,mode='nearest');DY=ndimage.map_coordinates(dy,[iy,ix],order=1,mode='nearest')
SW,SH=srcI.size
sy=(hy-DY)*(SH/H_H);sx=(hx-DX)*(SW/H_W)
src=np.asarray(srcI,np.float32)/255
warped=np.stack([ndimage.map_coordinates(src[...,c],[sy,sx],order=3,mode='reflect') for c in range(3)],-1)
del src
harUp=np.asarray(Image.fromarray((har*255).astype(np.uint8)).resize((OW,OH),Image.BICUBIC),np.float32)/255
# multiplicative detail transfer: harmonised colour + source fine structure
L=warped@np.array([.299,.587,.114],np.float32)+0.02
sig=float(sys.argv[2]) if len(sys.argv)>2 else 2.5
ratio=np.clip(L/ndimage.gaussian_filter(L,sig),0.55,1.8)
# Mosaic seams: edges strong in the source's low frequencies but absent in the harmonised image.
gm=lambda x:np.hypot(ndimage.sobel(x,0),ndimage.sobel(x,1))
Ls=ndimage.gaussian_filter(L,5);Lh=ndimage.gaussian_filter(harUp@np.array([.299,.587,.114],np.float32),5)
seam=np.clip((gm(Ls)/(gm(Lh)+0.004)-2.0)/3.0,0,1)
seam=np.clip(ndimage.maximum_filter(seam,7),0,1);seam=ndimage.gaussian_filter(seam,3)
ratio=1+(ratio-1)*(1-seam)
Image.fromarray((seam*255).astype(np.uint8)).resize((1000,963)).save('/tmp/sat/seam.png')
k=float(sys.argv[1]) if len(sys.argv)>1 else 1.0
base=harUp+0.35*(harUp-ndimage.gaussian_filter(harUp,(1.5,1.5,0)))
out=np.clip(base*(ratio**k)[...,None],0,1)
Image.fromarray((out*255+.5).astype(np.uint8)).save('/tmp/sat/out-4000.png')
np.save('/tmp/sat/field.npy',np.stack([dx,dy]))
print('done',OW,OH)
