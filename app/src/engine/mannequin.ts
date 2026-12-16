import * as THREE from 'three';

/**
 * Manichino neutro alto 1,8 m, piedi a y=0, guarda verso +Z.
 * Il corpo è uno scheletro (gruppo userData.part = 'manichino', snodi con userData.joint, vedi pose.ts);
 * contiene anche le sagome che possono sostituirlo nel video guida (userData.part).
 */
export function buildMannequin(mat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const visorMat = new THREE.MeshStandardMaterial({ color: 0x333333, roughness: 0.4 });

  /** Articolazione: un gruppo che ruota, posto nel punto di snodo (coordinate del genitore). */
  const joint = (parent: THREE.Object3D, name: string, x: number, y: number, z: number) => {
    const o = new THREE.Group();
    o.position.set(x, y, z);
    o.userData.joint = name;
    parent.add(o);
    return o;
  };
  const add = (parent: THREE.Object3D, geo: THREE.BufferGeometry, x: number, y: number, z: number, opts: { mat?: THREE.Material; rz?: number; scale?: Vec } = {}) => {
    const m = new THREE.Mesh(geo, opts.mat ?? mat);
    m.position.set(x, y, z);
    if (opts.rz) m.rotation.z = opts.rz;
    if (opts.scale) m.scale.set(...opts.scale);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
  };
  const cap = (r: number, len: number) => new THREE.CapsuleGeometry(r, len, 6, 16);

  // scheletro (cinematica diretta): le misure sono quelle del manichino fisso di prima, alto 1,8 m,
  // ora riferite agli snodi; in posa neutra la sagoma è identica
  const rig = new THREE.Group();
  rig.userData.part = 'manichino';
  g.add(rig);
  const hips = joint(rig, 'hips', 0, 0.95, 0);
  // bacino: porta il busto e piega, inclina o ruota sopra le gambe (che restano attaccate a hips)
  const pelvis = joint(hips, 'pelvis', 0, 0, 0);
  add(pelvis, cap(0.14, 0.08), 0, 0.03, 0, { scale: [1.1, 1, 0.75] });
  // busto, collo e testa (con "visiera" per leggere la direzione dello sguardo)
  const torso = joint(pelvis, 'torso', 0, 0.1, 0);
  add(torso, cap(0.16, 0.28), 0, 0.22, 0, { scale: [1.15, 1, 0.7] });
  const neck = joint(torso, 'neck', 0, 0.42, 0);
  add(neck, new THREE.CylinderGeometry(0.045, 0.05, 0.12, 16), 0, 0.05, 0);
  add(neck, new THREE.SphereGeometry(0.11, 32, 16), 0, 0.19, 0, { scale: [0.9, 1.1, 1] });
  add(neck, new THREE.BoxGeometry(0.13, 0.04, 0.05), 0, 0.21, 0.09, { mat: visorMat });
  // s = +1 lato sinistro del manichino (+X), -1 destro
  for (const [side, s] of [['l', 1], ['r', -1]] as const) {
    const shoulder = joint(torso, `${side}Shoulder`, s * 0.24, 0.37, 0);
    add(shoulder, cap(0.05, 0.24), s * 0.02, -0.14, 0, { rz: s * 0.12 });
    const elbow = joint(shoulder, `${side}Elbow`, s * 0.04, -0.29, 0);
    add(elbow, cap(0.042, 0.22), s * 0.01, -0.14, 0.02, { rz: s * 0.05 });
    add(elbow, new THREE.SphereGeometry(0.045, 16, 12), s * 0.02, -0.3, 0.02, { scale: [0.8, 1.2, 1] });
    const hip = joint(hips, `${side}Hip`, s * 0.1, -0.05, 0);
    add(hip, cap(0.07, 0.36), 0, -0.19, 0);
    const knee = joint(hip, `${side}Knee`, 0, -0.4, 0);
    add(knee, cap(0.055, 0.34), 0, -0.2, 0);
    // caviglia: tiene il piede piatto quando lo stinco si inclina (vedi applyPose)
    const ankle = joint(knee, `${side}Ankle`, 0, -0.44, 0);
    add(ankle, new THREE.BoxGeometry(0.1, 0.06, 0.24), 0, -0.03, 0.05);
  }

  // sagome sostitutive: segnano solo posizione e ingombro (il blocco anche la direzione)
  const proxies: [string, THREE.BufferGeometry][] = [
    ['cilindro', new THREE.CylinderGeometry(0.25, 0.25, 1.8, 40)],
    ['blocco', new THREE.BoxGeometry(0.5, 1.8, 0.3)],
  ];
  for (const [part, geo] of proxies) {
    const m = new THREE.Mesh(geo, mat);
    m.position.y = 0.9;
    m.castShadow = m.receiveShadow = true;
    m.userData.part = part;
    m.visible = false;
    g.add(m);
  }
  return g;
}

type Vec = [number, number, number];
