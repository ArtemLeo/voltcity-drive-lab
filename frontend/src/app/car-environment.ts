import * as T from 'three';

const noise = `
      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453);
      }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f*f*(3.-2.*f);
        return mix(mix(hash(i), hash(i+vec2(1,0)), f.x),
                   mix(hash(i+vec2(0,1)), hash(i+1.), f.x), f.y);
      }
      float detail(vec2 p) {
        return .52*noise(p)+.27*noise(p*2.1)+.14*noise(p*4.3)+.07*noise(p*9.);
      }
`;

// Project both camera rays and reflected rays onto the same wind-driven cloud layers.
export const daylight = `
  ${noise}
  uniform vec2 cloudOrigin;
  vec3 skyLight(vec3 d, float blur) {
    float elevation = max(.055,d.y);
    vec2 slope = d.xz / elevation;
    vec2 p = (cloudOrigin + slope * 175.) / 61.;
    float density = detail(p);
    float haze = smoothstep(.10,.40,d.y);
    float softness = .095 + blur * .85 + .12*(1.-haze);
    float cover = smoothstep(.565-softness,.565+softness,density);
    float veil = detail((cloudOrigin + slope * 410.) / vec2(175.,52.));
    vec3 blue = mix(vec3(.54,.79,1.18),vec3(.06,.255,.62),smoothstep(.0,.48,d.y));
    blue += .19*haze*smoothstep(.48,.8,veil);
    float edge = smoothstep(.49,.7,density);
    vec3 clouds = mix(vec3(3.6,3.55,3.4),vec3(1.03,1.28,1.65),edge);
    vec3 sunDir = normalize(vec3(400.,490.,-500.));
    float sun = max(dot(d,sunDir),0.);
    vec3 light = mix(blue,clouds,cover*haze*haze);
    light += vec3(1.,.9,.76)*(1.-.76*cover)*
      (1.6*pow(sun,16.)+12.*pow(sun,400./(1.+blur*18.))/(1.+blur*10.));
    return light;
  }
`;

// Reuse the overhead survey for a soft approximation of nearby ground and facade colours.
export function streetColors(canvas: HTMLCanvasElement) {
  const map = document.createElement('canvas');
  map.width = 800;
  map.height = 640;
  map.getContext('2d')!.drawImage(canvas, 0, 0, map.width, map.height);
  const texture = new T.CanvasTexture(map);
  texture.colorSpace = T.SRGBColorSpace;
  return texture;
}

export function reflectSky(
  material: T.MeshPhysicalMaterial,
  origin: T.Vector2,
  streets: T.Texture,
) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms['cloudOrigin'] = { value: origin };
    shader.uniforms['streetMap'] = { value: streets };
    const include = '#include <envmap_physical_pars_fragment>';
    shader.fragmentShader = shader.fragmentShader.replace(
      include,
      `
      ${include}
      ${daylight}
      uniform sampler2D streetMap;
      vec3 outdoorRadiance(vec3 viewDir, vec3 normal, float roughness) {
        vec3 low = getIBLRadiance(viewDir,normal,roughness);
        vec3 ray = transformDirectionByInverseViewMatrix(reflect(-viewDir,normal),viewMatrix);
        // Use world-space surface positions so highlights travel along the doors.
        vec3 point = cameraPosition - (vec4(vViewPosition,0.) * viewMatrix).xyz;
        float reach = clamp((point.y + .7) / max(.09,-ray.y),1.,16.);
        vec2 samplePos = point.xz + ray.xz * reach;
        vec2 uv = samplePos / vec2(1000.,800.);
        vec3 street = textureLod(streetMap,vec2(uv.x,1.-uv.y),.45 + 4.*roughness).rgb;
        float horizon = smoothstep(-.85,.12,ray.y);
        vec3 bounce = mix(vec3(.054,.065,.083),vec3(.34,.41,.49),horizon);
        bounce += .65*street/(street+.32);
        vec3 surroundings = .28*low + .72*bounce*envMapIntensity;
        float weight = smoothstep(-.16,.74,ray.y);
        if (weight == 0.) return surroundings;
        // Compress bright cloud reflections and broaden them on rough finishes.
        vec3 sky = skyLight(ray,roughness);
        sky = sky/(1.+.62*sky);
        sky = mix(sky,vec3(.39,.48,.60),smoothstep(.07,.42,roughness)*.65);
        return mix(surroundings, sky*envMapIntensity, weight);
      }
      #define getIBLRadiance outdoorRadiance
    `,
    );
  };
}

export function carEnvironment(pm: T.PMREMGenerator) {
  const scene = new T.Scene();
  const sphere = new T.SphereGeometry(10, 32, 16);
  const sky = new T.ShaderMaterial({
    side: T.BackSide,
    vertexShader: `
      varying vec3 direction;
      void main() {
        direction = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec3 direction;
      ${noise}
      void main() {
        vec3 d = normalize(direction);
        vec3 sky = mix(vec3(.54,.79,1.18),vec3(.16,.38,.74),smoothstep(0.,.86,d.y));
        // Irregular tree crowns over one shoulder and a low city skyline.
        float a = atan(d.x,d.z);
        float height = .08 + .22*hash(vec2(floor(a*9.),1.));
        float crown = smoothstep(.08,.32,-d.x)*(.78+.38*detail(d.zy*14.));
        if (d.y < height) sky = vec3(.055,.085,.12)+.23*step(.87,fract(a*36.));
        if (d.y < crown + .24*(noise(d.zy*105.)-.5)) sky = vec3(.014,.045,.036);
        if (d.y < 0.) sky = vec3(.075,.09,.12);
        gl_FragColor = vec4(sky,1.);
      }`,
  });
  scene.add(new T.Mesh(sphere, sky));
  const target = pm.fromScene(scene);
  sphere.dispose();
  sky.dispose();
  return target;
}
