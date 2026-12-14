import * as T from 'three'
import { mesh } from './assets.ts'

const presets = {
  sunset: {
    zenith: 0x291863,
    horizon: 0xff9970,
    water: 0x302963,
    sun: 0xffc56d,
    height: 0.09,
    density: 0.0025,
    power: 2.1,
  },
  tropicalDay: {
    zenith: 0x166be0,
    horizon: 0xffeed2,
    water: 0x007cb7,
    sun: 0xfff5ca,
    height: 0.48,
    density: 0.0009,
    power: 2.35,
  },
  midnight: {
    zenith: 0x040528,
    horizon: 0x534177,
    water: 0x070d30,
    sun: 0xa4dbff,
    height: 0.35,
    density: 0.002,
    power: 0.85,
  },
  fogValley: {
    zenith: 0x6686aa,
    horizon: 0xcce2df,
    water: 0x356579,
    sun: 0xfff7f4,
    height: 0.19,
    density: 0.018,
    power: 1.3,
  },
}
export type AtmospherePreset = keyof typeof presets
const vertexShader = `varying vec3 world;
void main(){vec4 p=modelMatrix*vec4(position,1.);world=p.xyz;gl_Position=projectionMatrix*viewMatrix*p;}`
const common = `varying vec3 world;
uniform float time;
uniform vec3 sun,lightColor,zenith,horizon,water;
float hash(vec2 p){vec3 a=fract(vec3(p.xyx)*.1031);a+=dot(a,a.yzx+33.33);return fract((a.x+a.y)*a.z);}
float noise(vec2 p){vec2 f=fract(p);f=f*f*(3.-2.*f);p=floor(p);
return mix(mix(hash(p),hash(p+vec2(1,0)),f.x),mix(hash(p+vec2(0,1)),hash(p+1.),f.x),f.y);}
void main(){vec3 ray=world-cameraPosition;vec3 d=normalize(ray);`
const output = `
#include <colorspace_fragment>
}`
export function createAtmosphere(scene: T.Scene, preset: AtmospherePreset = 'sunset', waterLevel = 0) {
  const p = presets[preset]
  const uniforms = {
    time: { value: 0 },
    sun: { value: new T.Vector3(-0.24, p.height, -1).normalize() },
    lightColor: { value: new T.Color(p.sun) },
    zenith: { value: new T.Color(p.zenith) },
    horizon: { value: new T.Color(p.horizon) },
    water: { value: new T.Color(p.water) },
  }
  const sky = mesh(
    scene,
    new T.SphereGeometry(4000, 32, 18),
    new T.ShaderMaterial({
      vertexShader,
      uniforms,
      side: T.BackSide,
      depthWrite: false,
      fragmentShader:
        common +
        `
    float h=max(0.,d.y);float r=length(d-sun);
    vec3 col=mix(horizon,zenith,smoothstep(0.,.55,sqrt(h)));
    vec2 uv=d.xz/max(.025,h)*vec2(.81,2.4)+time*.009;
    float cirrus=smoothstep(.51,.87,.55*noise(uv)+.3*noise(uv*2.)+.15*noise(uv*5.));
    col=mix(col,horizon,cirrus*.6*smoothstep(.04,.13,h));
    col+=lightColor*(.5*exp(-r*7.)+1.4*(1.-smoothstep(.044,.047,r)));
    gl_FragColor=vec4(col,1.);` +
        output,
    }),
  )
  sky.renderOrder = -10
  const ocean = mesh(
    scene,
    new T.PlaneGeometry(7500, 7500),
    new T.ShaderMaterial({
      vertexShader,
      uniforms,
      fragmentShader:
        common +
        `
    vec2 uv=world.xz*vec2(.37,1.9);float wave=noise(uv+time*.75)*.56+noise(uv*.4-time*.41)*.44;
    float path=length(normalize(d.xz)-normalize(sun.xz));
    float glint=exp(-path*7.)*smoothstep(.28,.69,wave);
    vec3 col=mix(water*(wave+.4),horizon,.54*pow(1.+d.y,6.));
    col+=glint*lightColor*1.6+smoothstep(.74,.91,wave)*horizon*.35;
    gl_FragColor=vec4(mix(col,horizon,smoothstep(200.,1500.,length(ray))),1.);` +
        output,
    }),
    0,
    waterLevel,
    0,
  )
  ocean.rotation.x = -Math.PI / 2
  const key = new T.DirectionalLight(p.sun, p.power)
  key.position.copy(uniforms.sun.value).multiplyScalar(200)
  scene.add(key, new T.HemisphereLight(p.horizon, p.zenith, p.power * 0.8))
  scene.fog = new T.FogExp2(p.horizon, p.density)
  return (camera: T.Camera, time: number) => {
    uniforms.time.value = time
    sky.position.copy(camera.position)
    ocean.position.x = camera.position.x
    ocean.position.z = camera.position.z
  }
}
