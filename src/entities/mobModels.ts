import * as THREE from 'three';
import { MobType } from '../types/game';

export interface RiggedActor {
  root: THREE.Group;
  head: THREE.Object3D;
  limbs: THREE.Object3D[];
  bodyMaterials: THREE.MeshStandardMaterial[];
  shadowDisc: THREE.Mesh;
  woolMeshes?: THREE.Object3D[];
}

export interface MobModelOptions {
  helmet?: boolean;
  baby?: boolean;
}

function makePixelFaceTexture(
  bgHex: string,
  eyeHex: string,
  accentHex: string,
  kind: 'animal' | 'zombie' | 'skeleton' | 'spider' | 'creeper' | 'player',
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 16;
  const g = c.getContext('2d')!;
  g.fillStyle = bgHex;
  g.fillRect(0, 0, 16, 16);

  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      if ((x * 7 + y * 13) % 5 === 0) {
        g.fillStyle = 'rgba(0,0,0,0.08)';
        g.fillRect(x, y, 1, 1);
      } else if ((x * 11 + y * 3) % 7 === 0) {
        g.fillStyle = 'rgba(255,255,255,0.06)';
        g.fillRect(x, y, 1, 1);
      }
    }
  }

  if (kind === 'creeper') {
    g.fillStyle = '#111611';
    g.fillRect(2, 4, 4, 4);
    g.fillRect(10, 4, 4, 4);
    g.fillRect(6, 8, 4, 4);
    g.fillRect(4, 10, 2, 5);
    g.fillRect(10, 10, 2, 5);
  } else if (kind === 'spider') {
    g.fillStyle = '#d91e2b';
    g.fillRect(2, 5, 2, 2);
    g.fillRect(5, 4, 2, 2);
    g.fillRect(9, 4, 2, 2);
    g.fillRect(12, 5, 2, 2);
    g.fillRect(4, 8, 2, 2);
    g.fillRect(10, 8, 2, 2);
  } else if (kind === 'skeleton') {
    g.fillStyle = '#1c1d21';
    g.fillRect(3, 5, 3, 3);
    g.fillRect(10, 5, 3, 3);
    g.fillRect(7, 9, 2, 2);
    g.fillRect(3, 12, 10, 2);
  } else if (kind === 'zombie') {
    g.fillStyle = '#182418';
    g.fillRect(3, 6, 3, 2);
    g.fillRect(10, 6, 3, 2);
    g.fillStyle = '#2d472c';
    g.fillRect(5, 11, 6, 2);
  } else if (kind === 'player') {
    g.fillStyle = accentHex;
    g.fillRect(0, 0, 16, 4);
    g.fillRect(0, 4, 2, 2);
    g.fillRect(14, 4, 2, 2);
    g.fillStyle = '#ffffff';
    g.fillRect(3, 7, 3, 2);
    g.fillRect(10, 7, 3, 2);
    g.fillStyle = eyeHex;
    g.fillRect(4, 7, 2, 2);
    g.fillRect(10, 7, 2, 2);
    g.fillStyle = '#8a5940';
    g.fillRect(6, 12, 4, 1);
  } else {
    g.fillStyle = '#ffffff';
    g.fillRect(2, 5, 3, 2);
    g.fillRect(11, 5, 3, 2);
    g.fillStyle = eyeHex;
    g.fillRect(3, 5, 2, 2);
    g.fillRect(11, 5, 2, 2);
    g.fillStyle = accentHex;
    g.fillRect(5, 9, 6, 4);
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect(6, 10, 1, 2);
    g.fillRect(9, 10, 1, 2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  return tex;
}

function makeSkinTexture(baseHex: string, spotHex?: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 16;
  const g = c.getContext('2d')!;
  g.fillStyle = baseHex;
  g.fillRect(0, 0, 16, 16);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const h = (x * 19 + y * 37) % 11;
      if (spotHex && h < 3 && (x + y) % 4 < 2) {
        g.fillStyle = spotHex;
        g.fillRect(x, y, 2, 2);
      } else if (h === 4) {
        g.fillStyle = 'rgba(0,0,0,0.09)';
        g.fillRect(x, y, 1, 1);
      } else if (h === 8) {
        g.fillStyle = 'rgba(255,255,255,0.07)';
        g.fillRect(x, y, 1, 1);
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  return tex;
}

let sharedShadowGeo: THREE.CircleGeometry | null = null;
let sharedShadowMat: THREE.MeshBasicMaterial | null = null;

function createContactShadow(radius: number): THREE.Mesh {
  if (!sharedShadowGeo) {
    sharedShadowGeo = new THREE.CircleGeometry(1, 12);
    sharedShadowGeo.rotateX(-Math.PI / 2);
  }
  if (!sharedShadowMat) {
    sharedShadowMat = new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
  }
  const m = new THREE.Mesh(sharedShadowGeo, sharedShadowMat);
  m.scale.set(radius, 1, radius);
  m.position.y = 0.025;
  return m;
}

function makeBoxPart(
  w: number,
  h: number,
  d: number,
  mat: THREE.MeshStandardMaterial,
  frontMat?: THREE.MeshStandardMaterial,
): THREE.Mesh {
  const geo = new THREE.BoxGeometry(w, h, d);
  const materials = frontMat ? [mat, mat, mat, mat, frontMat, mat] : mat;
  const mesh = new THREE.Mesh(geo, materials);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function createMobModel(type: MobType, opts?: MobModelOptions): RiggedActor {
  const root = new THREE.Group();
  const bodyMaterials: THREE.MeshStandardMaterial[] = [];
  const limbs: THREE.Object3D[] = [];
  const woolMeshes: THREE.Object3D[] = [];

  const registerMat = (hex: string, roughness: number, spotHex?: string, metalness = 0.04) => {
    const tex = makeSkinTexture(hex, spotHex);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      color: 0xffffff,
      roughness,
      metalness,
    });
    bodyMaterials.push(mat);
    return mat;
  };

  const registerFace = (
    bgHex: string,
    eyeHex: string,
    accentHex: string,
    kind: 'animal' | 'zombie' | 'skeleton' | 'spider' | 'creeper' | 'player',
    roughness = 0.78,
  ) => {
    const tex = makePixelFaceTexture(bgHex, eyeHex, accentHex, kind);
    const mat = new THREE.MeshStandardMaterial({ map: tex, color: 0xffffff, roughness, metalness: 0.04 });
    bodyMaterials.push(mat);
    return mat;
  };

  let head: THREE.Object3D = new THREE.Group();
  let shadowRadius = 0.55;

  if (type === 'pig' || type === 'cow' || type === 'sheep') {
    const isCow = type === 'cow';
    const isSheep = type === 'sheep';
    const primaryHex = isCow ? '#4e3929' : isSheep ? '#ecece6' : '#f0a6a6';
    const spotHex = isCow ? '#e6e2d8' : undefined;
    const accentHex = isCow ? '#9b8d82' : isSheep ? '#d5b9a3' : '#d67878';

    const bodyMat = registerMat(primaryHex, isSheep ? 0.95 : 0.78, spotHex);
    const skinMat = registerMat(isSheep ? '#d5b9a3' : primaryHex, 0.72);
    const hoofMat = registerMat('#2a2422', 0.45);
    const faceMat = registerFace(isSheep ? '#d5b9a3' : primaryHex, '#181818', accentHex, 'animal');

    const legH = isCow ? 0.58 : isSheep ? 0.5 : 0.38;
    const bodyY = legH + (isCow ? 0.34 : 0.28);

    if (isSheep) {
      // Inner sheared torso + removable outer wool fleece coat
      const innerBody = makeBoxPart(0.54, 0.46, 0.88, skinMat);
      innerBody.position.set(0, bodyY, 0);
      root.add(innerBody);

      const fleece = makeBoxPart(0.68, 0.6, 1.02, bodyMat);
      fleece.position.set(0, bodyY, 0);
      root.add(fleece);
      woolMeshes.push(fleece);
    } else {
      const body = makeBoxPart(isCow ? 0.72 : 0.62, isCow ? 0.66 : 0.54, isCow ? 1.18 : 0.96, bodyMat);
      body.position.set(0, bodyY, 0);
      root.add(body);
    }

    const headGroup = new THREE.Group();
    headGroup.position.set(0, bodyY + (isCow ? 0.24 : 0.16), isCow ? 0.68 : 0.56);
    const headBox = makeBoxPart(0.46, 0.44, 0.46, skinMat, faceMat);
    headGroup.add(headBox);

    if (type === 'pig') {
      const snout = makeBoxPart(0.24, 0.16, 0.12, registerMat('#df8686', 0.55));
      snout.position.set(0, -0.06, 0.26);
      headGroup.add(snout);
    } else if (isCow) {
      const hornL = makeBoxPart(0.07, 0.16, 0.07, hoofMat);
      hornL.position.set(-0.22, 0.22, 0.02);
      const hornR = makeBoxPart(0.07, 0.16, 0.07, hoofMat);
      hornR.position.set(0.22, 0.22, 0.02);
      headGroup.add(hornL, hornR);
    } else if (isSheep) {
      const tuft = makeBoxPart(0.48, 0.16, 0.44, bodyMat);
      tuft.position.set(0, 0.22, -0.02);
      headGroup.add(tuft);
      woolMeshes.push(tuft);
    }
    root.add(headGroup);
    head = headGroup;

    const legOffsets: Array<[number, number]> = [
      [-0.2, 0.32],
      [0.2, 0.32],
      [-0.2, -0.32],
      [0.2, -0.32],
    ];
    for (const [lx, lz] of legOffsets) {
      const pivot = new THREE.Group();
      pivot.position.set(lx, legH, lz);
      const legMesh = makeBoxPart(0.18, legH, 0.18, skinMat);
      legMesh.position.y = -legH / 2;
      const hoof = makeBoxPart(0.19, 0.1, 0.19, hoofMat);
      hoof.position.y = -legH + 0.05;
      pivot.add(legMesh, hoof);
      root.add(pivot);
      limbs.push(pivot);
    }
    shadowRadius = isCow ? 0.65 : 0.52;
  } else if (type === 'chicken') {
    const featherMat = registerMat('#f5f5f0', 0.85);
    const beakMat = registerMat('#e8a934', 0.45);
    const wattleMat = registerMat('#c92a2a', 0.55);
    const faceMat = registerFace('#f5f5f0', '#181818', '#e8a934', 'animal');

    const body = makeBoxPart(0.42, 0.36, 0.52, featherMat);
    body.position.set(0, 0.46, 0);
    root.add(body);

    const wingL = makeBoxPart(0.08, 0.24, 0.38, featherMat);
    wingL.position.set(-0.25, 0.48, 0);
    const wingR = makeBoxPart(0.08, 0.24, 0.38, featherMat);
    wingR.position.set(0.25, 0.48, 0);
    root.add(wingL, wingR);

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.72, 0.24);
    const hBox = makeBoxPart(0.26, 0.32, 0.26, featherMat, faceMat);
    const beak = makeBoxPart(0.14, 0.09, 0.14, beakMat);
    beak.position.set(0, -0.02, 0.18);
    const wattle = makeBoxPart(0.09, 0.1, 0.08, wattleMat);
    wattle.position.set(0, -0.11, 0.14);
    headGroup.add(hBox, beak, wattle);
    root.add(headGroup);
    head = headGroup;

    for (const lx of [-0.1, 0.1]) {
      const pivot = new THREE.Group();
      pivot.position.set(lx, 0.28, 0);
      const leg = makeBoxPart(0.06, 0.28, 0.06, beakMat);
      leg.position.y = -0.14;
      pivot.add(leg);
      root.add(pivot);
      limbs.push(pivot);
    }
    shadowRadius = 0.35;
  } else if (type === 'zombie' || type === 'skeleton') {
    const isSkel = type === 'skeleton';
    const skinMat = registerMat(isSkel ? '#dcd9cc' : '#58824b', isSkel ? 0.65 : 0.8);
    const shirtMat = registerMat(isSkel ? '#c7c3b5' : '#2d7a7f', 0.85);
    const pantsMat = registerMat(isSkel ? '#b8b4a6' : '#3a3f7d', 0.88);
    const faceMat = registerFace(isSkel ? '#dcd9cc' : '#58824b', '#141c14', '#2e4a2b', isSkel ? 'skeleton' : 'zombie');

    const limbW = isSkel ? 0.14 : 0.22;
    const torso = makeBoxPart(isSkel ? 0.42 : 0.5, 0.72, isSkel ? 0.22 : 0.28, shirtMat);
    torso.position.set(0, 1.06, 0);
    root.add(torso);

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 1.66, 0);
    const headMesh = makeBoxPart(0.48, 0.48, 0.48, skinMat, faceMat);
    headGroup.add(headMesh);

    if (opts?.helmet) {
      const helmMat = registerMat('#c4ccd4', 0.35, undefined, 0.55);
      const helmTop = makeBoxPart(0.54, 0.22, 0.54, helmMat);
      helmTop.position.set(0, 0.18, 0);
      headGroup.add(helmTop);
    }

    root.add(headGroup);
    head = headGroup;

    for (const lx of [-0.14, 0.14]) {
      const legPivot = new THREE.Group();
      legPivot.position.set(lx, 0.7, 0);
      const leg = makeBoxPart(limbW, 0.7, limbW, pantsMat);
      leg.position.y = -0.35;
      legPivot.add(leg);
      root.add(legPivot);
      limbs.push(legPivot);
    }

    for (const ax of [-0.36, 0.36]) {
      const armPivot = new THREE.Group();
      armPivot.position.set(ax, 1.36, 0);
      const arm = makeBoxPart(limbW, 0.68, limbW, skinMat);
      arm.position.y = -0.3;
      armPivot.rotation.x = -Math.PI * 0.44;
      armPivot.add(arm);
      if (isSkel && ax > 0) {
        const bowMat = registerMat('#7d522b', 0.55);
        const bow = makeBoxPart(0.06, 0.62, 0.14, bowMat);
        bow.position.set(0, -0.58, 0.12);
        armPivot.add(bow);
      }
      root.add(armPivot);
      limbs.push(armPivot);
    }
    shadowRadius = 0.48;
  } else if (type === 'spider') {
    const bodyMat = registerMat('#2a242c', 0.55, '#3b3340');
    const faceMat = registerFace('#252028', '#d91e2b', '#1b161e', 'spider', 0.45);

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.42, 0.46);
    headGroup.add(makeBoxPart(0.46, 0.38, 0.42, bodyMat, faceMat));
    root.add(headGroup);
    head = headGroup;

    const thorax = makeBoxPart(0.36, 0.32, 0.36, bodyMat);
    thorax.position.set(0, 0.4, 0.08);
    const abdomen = makeBoxPart(0.62, 0.48, 0.72, bodyMat);
    abdomen.position.set(0, 0.48, -0.46);
    root.add(thorax, abdomen);

    for (const side of [-1, 1]) {
      for (let i = 0; i < 4; i++) {
        const pivot = new THREE.Group();
        pivot.position.set(side * 0.24, 0.38, 0.18 - i * 0.18);
        const leg = makeBoxPart(0.75, 0.1, 0.1, bodyMat);
        leg.position.set(side * 0.34, -0.14, 0);
        leg.rotation.z = side * -0.42;
        pivot.add(leg);
        root.add(pivot);
        limbs.push(pivot);
      }
    }
    shadowRadius = 0.72;
  } else {
    // Creeper
    const skinMat = registerMat('#4aa844', 0.82, '#357a31');
    const faceMat = registerFace('#4aa844', '#111611', '#111611', 'creeper');

    const torso = makeBoxPart(0.48, 0.86, 0.34, skinMat);
    torso.position.set(0, 0.85, 0);
    root.add(torso);

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 1.52, 0);
    headGroup.add(makeBoxPart(0.5, 0.5, 0.5, skinMat, faceMat));
    root.add(headGroup);
    head = headGroup;

    const footPos: Array<[number, number]> = [
      [-0.16, 0.18],
      [0.16, 0.18],
      [-0.16, -0.18],
      [0.16, -0.18],
    ];
    for (const [fx, fz] of footPos) {
      const pivot = new THREE.Group();
      pivot.position.set(fx, 0.42, fz);
      const leg = makeBoxPart(0.22, 0.42, 0.22, skinMat);
      leg.position.y = -0.21;
      pivot.add(leg);
      root.add(pivot);
      limbs.push(pivot);
    }
    shadowRadius = 0.48;
  }

  if (opts?.baby) {
    head.scale.setScalar(1.35);
    root.scale.setScalar(0.55);
  }

  const shadowDisc = createContactShadow(shadowRadius);
  root.add(shadowDisc);

  return {
    root,
    head,
    limbs,
    bodyMaterials,
    shadowDisc,
    woolMeshes: woolMeshes.length > 0 ? woolMeshes : undefined,
  };
}

export function createPlayerModel(): RiggedActor {
  const root = new THREE.Group();
  const bodyMaterials: THREE.MeshStandardMaterial[] = [];
  const limbs: THREE.Object3D[] = [];

  const mkMat = (hex: string, roughness: number) => {
    const m = new THREE.MeshStandardMaterial({ map: makeSkinTexture(hex), color: 0xffffff, roughness, metalness: 0.05 });
    bodyMaterials.push(m);
    return m;
  };

  const skinMat = mkMat('#d9a882', 0.72);
  const shirtMat = mkMat('#3582a8', 0.82);
  const pantsMat = mkMat('#3c4a6b', 0.88);
  const bootMat = mkMat('#3a2e26', 0.52);
  const faceTex = makePixelFaceTexture('#d9a882', '#265c99', '#4a3222', 'player');
  const faceMat = new THREE.MeshStandardMaterial({ map: faceTex, color: 0xffffff, roughness: 0.72 });
  bodyMaterials.push(faceMat);

  const torso = makeBoxPart(0.5, 0.72, 0.28, shirtMat);
  torso.position.set(0, 1.06, 0);
  root.add(torso);

  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.66, 0);
  headGroup.add(makeBoxPart(0.48, 0.48, 0.48, skinMat, faceMat));
  root.add(headGroup);

  for (const lx of [-0.14, 0.14]) {
    const p = new THREE.Group();
    p.position.set(lx, 0.7, 0);
    const leg = makeBoxPart(0.22, 0.56, 0.22, pantsMat);
    leg.position.y = -0.28;
    const boot = makeBoxPart(0.23, 0.16, 0.24, bootMat);
    boot.position.y = -0.62;
    p.add(leg, boot);
    root.add(p);
    limbs.push(p);
  }

  for (const ax of [-0.36, 0.36]) {
    const p = new THREE.Group();
    p.position.set(ax, 1.36, 0);
    const arm = makeBoxPart(0.2, 0.66, 0.2, shirtMat);
    arm.position.y = -0.22;
    const hand = makeBoxPart(0.19, 0.18, 0.19, skinMat);
    hand.position.y = -0.58;
    p.add(arm, hand);
    root.add(p);
    limbs.push(p);
  }

  const shadowDisc = createContactShadow(0.48);
  root.add(shadowDisc);
  return { root, head: headGroup, limbs, bodyMaterials, shadowDisc };
}

export function disposeActor(actor: RiggedActor): void {
  actor.root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj !== actor.shadowDisc) {
      obj.geometry.dispose();
    }
  });
  for (const mat of actor.bodyMaterials) {
    if (mat.map) mat.map.dispose();
    mat.dispose();
  }
}
