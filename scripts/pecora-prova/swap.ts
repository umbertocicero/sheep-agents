export function swap(g: any, THREE: any, F: any) {
  const s = g.sheep;
  const wool = F.feltMat({ emissive: 0x43454c }, 1, 0.45, 0.16);
  const skin = F.feltMat({ emissive: 0x120e0d }, 0.9, 0.3, 0.3);
  const gloss = new THREE.MeshPhongMaterial({ vertexColors: true, emissive: 0x55565c, specular: 0x666666, shininess: 90 });
  const dark = new THREE.MeshPhongMaterial({ vertexColors: true, specular: 0x555555, shininess: 80 });
  const set = (m: any, geo: any, mat: any) => { m.geometry = geo; m.material = mat; };
  set(s.body, F.feltBody(4), wool); set(s.bodyFar, F.feltBody(1), wool); set(s.neck, F.feltNeck(), wool); set(s.cap, F.feltCap(), wool);
  set(s.head, F.feltHead(), skin); set(s.legs, F.feltLeg(), skin); set(s.lids, F.feltLid(), skin);
  set(s.eyes, F.feltEye(), gloss); set(s.pupils, F.feltPupil(), dark);
  s.mouth.visible = false;
  console.log('tri', ['body', 'bodyFar', 'neck', 'cap', 'head', 'legs'].map((k) => `${k} ${s[k].geometry.index.count / 3}`).join(', '));
}
