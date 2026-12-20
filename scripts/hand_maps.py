"""Blender UV baker for the two pianist rest shapes. RGB ORM = occlusion, roughness, metalness."""
import math
import bpy
import numpy as np
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

SIZE = 1024


def bake_relief(root, heads):
    # Bind-space millimetre-scale lobes, sampled again at every NEW edge vertex.
    z,x = np.mgrid[0:430,0:320]
    x,z = (x+.5)*.002-.36, (z+.5)*.002+.70
    def vessel(paths):
        field = np.zeros_like(x)
        for width, points in paths:
            # Round the branch bends and taper as the vein recedes below skin.
            for _ in range(2):
                points = [points[0]]+[(a+(c-a)*t,b+(d-b)*t)
                            for (a,b),(c,d) in zip(points,points[1:]) for t in (.25,.75)]+[points[-1]]
            for step,((a,b),(c,d)) in enumerate(zip(points,points[1:])):
                t=np.clip(((x-a)*(c-a)+(z-b)*(d-b))/((c-a)**2+(d-b)**2),0,1)
                r2=(x-a-t*(c-a))**2+(z-b-t*(d-b))**2
                fade=np.clip((len(points)-1-step-t)/5,0,1)
                field=np.maximum(field,fade*width*np.exp(-r2/(.011*width)**2))
        return field*np.clip((z-.76)/.07,0,1)
    left=vessel([(1,[(.135,.74),(.108,.833),(.103,.896),(.096,.954),(.074,1.01),(.056,1.044),(.05,1.095)]),
        (.72,[(.089,.984),(.115,1.018),(.129,1.124)]),
        (.84,[(-.01,.797),(-.013,.866),(-.035,.945),(-.026,.993),(-.063,1.115)]),
        (.56,[(-.032,1.013),(.015,1.04),(.063,1.024)])])
    right=vessel([(1,[(.019,.724),(.032,.814),(.009,.922),(.013,.986),(.029,1.055),(.019,1.103)]),
        (.7,[(.01,.98),(-.042,1.018),(-.061,1.091)]),
        (.94,[(.17,.748),(.131,.871),(.114,.969),(.093,1.039),(.111,1.124)]),
        (.63,[(.093,1.039),(.045,1.05),(.024,1.024)])])
    folds, tendons = np.zeros_like(x),np.zeros_like(x)
    for i,name in enumerate(('index','middle','ring','pinky','thumb')):
        joints = [heads[name+'_%02d'%j] for j in (1,2,3)]
        if i<4:
            t = (z-.84)/(joints[0].z-.84)
            lane = (.012+i*.039)*(1-t)+joints[0].x*t
            tendons += np.exp(-((x-lane)/.014)**2)*np.sin(np.pi*np.clip(t,0,1))**2
        for j,p in enumerate(joints):
            if i==4 and j==0: continue
            axis = joints[min(j+1,2)]-joints[max(j-1,0)]
            angle = math.atan2(axis.x,axis.z)
            a,b = math.cos(angle),math.sin(angle)
            u,v = (x-p.x)*a-(z-p.z)*b,(x-p.x)*b+(z-p.z)*a
            span = (.034,.029,.024)[j]*(.82 if i==3 else 1)
            v += .003*np.sin(u*90+i+j)+.002*(u/span)**2
            folds += np.exp(-(u/span)**4)*(.85*np.exp(-(v/.0048)**2)+
                       .45*np.exp(-((v+.011)/.0038)**2)+.36*np.exp(-((v-.010)/.0032)**2))
    field = np.stack([left,right,folds,tendons],axis=-1)
    (root/'public'/'hands').mkdir(exist_ok=True)
    (np.clip(field,0,1)*255).round().astype(np.uint8).tofile(root/'public/hands/relief.bin')


def surface(mesh, key, heads):
    points = [p.co.copy() for p in key.data]
    triangles = [tuple(t.vertices) for t in mesh.loop_triangles]
    tree = BVHTree.FromPolygons(points, triangles, all_triangles=True)
    joints = [p for name, p in heads.items() if name.endswith(('_01','_02','_03'))]
    rays = []
    for i in range(32):
        a, r = i * 2.399963, math.sqrt((i + .5) / 32)
        rays.append(Vector((r*math.cos(a), r*math.sin(a), math.sqrt(1-r*r))))
    bones = bpy.data.objects['rig'].data.bones
    frames = []
    for f,name in enumerate(('thumb','index','middle','ring','pinky')):
        frame = bones[name+'_03'].matrix_local.inverted()
        if not f: frame = Matrix.Rotation(-.88,4,'Y') @ frame
        local = [frame @ p for p in points if (p-heads[name+'_03']).length < .116]
        length = max(p.y for p in local if abs(p.x)<.031 and abs(p.z)<.05)
        frames.append((frame,length))
    data = []
    for i, p in enumerate(points):
        n = mesh.vertices[i].normal
        rot = n.to_track_quat('Z', 'Y')
        start = p + n * .00065
        hits = (tree.ray_cast(start, rot @ d, .115)[3] for d in rays)
        ao = 1 - .83 * sum(1-h/.115 for h in hits if h is not None)/len(rays)
        warm = math.exp(-min((p-j).length_squared for j in joints)/.004)
        # Estimate local optical path through the opposite surface.
        depth = tree.ray_cast(p-n*.0007,-n,.24)[3]
        thin = math.exp(-max(.0,(depth if depth else .24)-.025)/.063)
        nail,edge,ridge = 0,0,0
        for f,(frame,length) in enumerate(frames):
            q = frame @ p
            if not .23*length < q.y < length*1.04 or not -.066 < q.z < -.004: continue
            dorsal = -(frame.to_3x3() @ n).z
            if dorsal < .27: continue
            u = (q.x+(.002,.004,.003,.002,0)[f])/((.03,.023,.024,.022,.019)[f]*(.85 if key.name=='female' else 1))
            v = q.y/length
            base,tip = (.42 if not f else .35)+.095*u*u,.971-.08*u*u
            margin = min(1-abs(u), (v-base)*2.5,(tip-v)*2.5)
            if margin < -.18: continue
            nail = min(1,max(0,(margin+.10)*6))*min(1,(dorsal-.27)*2.7)
            edge = nail*max(.5*math.exp(-((v-base-.053)/.051)**2),min(1,max(0,(v-tip+.106)*14)))
            ridge = nail*math.cos(u*35)*.022-.19*math.exp(-((margin+.045)/.087)**2)+.30*nail
        data.append((ao,warm,max(0,n.y),thin,nail,edge,ridge,mesh.vertices[i].co.x,mesh.vertices[i].co.z))
    data = np.asarray(data)
    atlas = np.zeros((SIZE,SIZE,9), dtype=np.float32)
    uv = np.array([l.uv[:] for l in mesh.uv_layers.active.data])*SIZE-.5
    for t in mesh.loop_triangles:
        a,b,c = uv[list(t.loops)]
        lo = np.maximum(0,np.ceil(np.minimum(np.minimum(a,b),c)).astype(int))
        hi = np.minimum(SIZE-1,np.floor(np.maximum(np.maximum(a,b),c)).astype(int))
        if np.any(lo>hi):
            continue
        u,v = b-a,c-a
        det = u[0]*v[1]-u[1]*v[0]
        if abs(det)<1e-8:
            continue
        y,x = np.mgrid[lo[1]:hi[1]+1,lo[0]:hi[0]+1]
        s = ((x-a[0])*v[1]-(y-a[1])*v[0])/det
        q = ((y-a[1])*u[0]-(x-a[0])*u[1])/det
        mask = (s>=0)&(q>=0)&(s+q<=1)
        w = np.stack([1-s-q,s,q],axis=-1)
        atlas[y[mask],x[mask]] = w[mask] @ data[list(t.vertices)]
    # Dilate UV islands for mip filtering.
    for _ in range(6):
        for axis in (0,1):
            for step in (-1,1):
                empty = atlas[:,:,0]==0
                atlas[empty] = np.roll(atlas,step,axis)[empty]
    atlas[atlas[:,:,0]==0,0] = 1
    return atlas.transpose(2,0,1)


def bake_material(root, mesh, key, style, heads):
    female = style == 'female'
    out = root/'public'/'hands'
    out.mkdir(exist_ok=True)
    mesh.calc_loop_triangles()
    ao, joint, dorsal, thin, nail, edge, ridge, x, z = surface(mesh, key, heads)
    rng = np.random.default_rng(127 if female else 331)

    def noise(n,m):
        values = rng.standard_normal((n,m))
        def coord(k):
            f = np.arange(SIZE)*k/SIZE
            t = f%1
            return f.astype(int), t*t*(3-2*t)
        x,u = coord(m)
        y,v = coord(n)
        row = values[:,x]*(1-u)+values[:,(x+1)%m]*u
        return row[y]*(1-v[:,None])+row[(y+1)%n]*v[:,None]

    pigment = noise(28,28)*.65 + noise(91,91)*.35
    pores = noise(480,480)
    creases = np.exp(-4*(noise(175,54)+.28*pores)**2)
    height = (.11*pores + .08*noise(238,238) - (.10+.18*joint)*creases)
    # The broad grooves are modelled. Bake narrower broken satellites and
    # a raised lip in tangent space, following the actual phalanx directions.
    wrinkles = np.zeros_like(x)
    for i,finger in enumerate(('index','middle','ring','pinky','thumb')):
        chain = [heads[finger+'_%02d'%j] for j in (1,2,3)]
        for j,p in enumerate(chain):
            if not j and i==4: continue
            mask = ((x-p.x)**2+(z-p.z)**2 < .055**2) & (dorsal>.08)
            axis = chain[min(j+1,2)]-chain[max(j-1,0)]
            angle = math.atan2(axis.x,axis.z)
            a,b = math.cos(angle),math.sin(angle)
            xx,zz=x[mask]-p.x,z[mask]-p.z
            u,v = xx*a-zz*b,xx*b+zz*a
            span = (.034,.029,.024)[j]*(.82 if i==3 else 1)
            v += .003*np.sin(u*90+i+j)+.002*(u/span)**2
            for k in (-2,-1,0,1,2):
                d = v-.0054*k+.0013*np.sin(u*160+k+i)+.0008*pores[mask]
                fade = np.exp(-(u/(span*(1-.085*abs(k))))**4)
                wrinkles[mask] += fade*np.exp(-(d/.00195)**2)*(1-.19*abs(k))
    wrinkles *= dorsal*(1-nail)
    height = height*(1-.91*nail)+ridge-.38*wrinkles
    dy,dx = np.gradient(height * (.76 if female else 1.0))
    normal = np.stack([-dx,-dy,np.ones_like(dx)],axis=-1)
    normal /= np.linalg.norm(normal,axis=2,keepdims=True)
    rough = (.515 if female else .555)+.032*pigment+.022*pores+.044*creases-.035*dorsal
    tint = np.array([231,184,163] if female else [219,171,149])/255
    color = tint + pigment[:,:,None]*[.009,.014,.013] - joint[:,:,None]*[.002,.036,.029]
    color -= wrinkles[:,:,None]*[.034,.050,.045]
    color += nail[:,:,None]*[.026,-.012,.035]+edge[:,:,None]*[.054,.10,.095]
    rough = rough*(1-nail)+(.28+.013*pores)*nail
    orm = np.stack([ao,rough,np.zeros_like(ao)],axis=-1)
    mat = bpy.data.materials.new(style.title()+' skin')
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = nodes.get('Principled BSDF')
    bsdf.inputs['IOR'].default_value = 1.4
    bsdf.inputs['Subsurface Weight'].default_value = .08
    bsdf.inputs['Subsurface Scale'].default_value = .006

    def texture(name, rgb, y):
        image = bpy.data.images.new(style+'-'+name,SIZE,SIZE,alpha=False)
        image.colorspace_settings.name = 'Non-Color'
        rgba = np.ones((SIZE,SIZE,4), dtype=np.float32)
        rgba[:,:,:3] = np.clip(rgb,0,1)
        image.pixels.foreach_set(rgba.ravel())
        image.filepath_raw = str(out/(image.name+'.png'))
        image.file_format = 'PNG'
        image.save()
        if name=='color':
            image.colorspace_settings.name = 'sRGB'
        image.pack()
        node = nodes.new('ShaderNodeTexImage')
        node.image = image
        node.location = (-880,y)
        return node.outputs[0]

    links.new(texture('color',color,420),bsdf.inputs['Base Color'])
    split = nodes.new('ShaderNodeSeparateColor')
    split.location = (-460,80)
    links.new(texture('orm',orm,60),split.inputs[0])
    links.new(split.outputs[1],bsdf.inputs['Roughness'])
    links.new(split.outputs[2],bsdf.inputs['Metallic'])
    normal_node = nodes.new('ShaderNodeNormalMap')
    normal_node.location = (-460,-270)
    links.new(texture('normal',normal*.5+.5,-300),normal_node.inputs['Color'])
    links.new(normal_node.outputs[0],bsdf.inputs['Normal'])
    tissue = nodes.new('ShaderNodeSeparateColor')
    tissue.location = (-460,-640)
    links.new(texture('tissue',np.stack([thin,nail,edge],axis=-1),-670), tissue.inputs[0])
    amount = nodes.new('ShaderNodeMath')
    amount.operation = 'MULTIPLY_ADD'
    amount.location = (-220,-620)
    amount.inputs[1].default_value = .20
    amount.inputs[2].default_value = .055
    links.new(tissue.outputs[0],amount.inputs[0])
    links.new(amount.outputs[0],bsdf.inputs['Subsurface Weight'])
    links.new(tissue.outputs[1],bsdf.inputs['Coat Weight'])
    bsdf.inputs['Coat Roughness'].default_value = .31
    return mat
