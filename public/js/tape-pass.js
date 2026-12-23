import * as THREE from 'three';

// Desktop-only screen pass. XR renders directly to the headset framebuffer.
export class TapePass {
  constructor(renderer) {
    this.renderer=renderer; this.size=new THREE.Vector2();
    this.target=new THREE.WebGLRenderTarget(1,1,{depthBuffer:true});
    this.target.texture.magFilter=THREE.NearestFilter;
    this.scene=new THREE.Scene(); this.camera=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
    this.material=new THREE.ShaderMaterial({
      depthTest:false,depthWrite:false,
      uniforms:{image:{value:this.target.texture},time:{value:0},strength:{value:1}},
      vertexShader:'varying vec2 uvScreen; void main(){uvScreen=uv;gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader:`
        uniform sampler2D image; uniform float time; uniform float strength; varying vec2 uvScreen;
        float hash(float n){return fract(sin(n*127.1)*43758.5453);}
        void main(){
          vec2 uv=uvScreen;
          float event=step(.975,hash(floor(time*2.)));
          float band=1.-smoothstep(.0,.035,abs(fract(uv.y-time*.09)-.5));
          uv.x+=strength*event*band*.018*sin(uv.y*150.+time*30.);
          float fringe=strength*(.00025+length(uv-.5)*.0018+event*band*.002);
          vec3 c=vec3(texture2D(image,clamp(uv+vec2(fringe,0.),0.,1.)).r,
                      texture2D(image,clamp(uv,0.,1.)).g,
                      texture2D(image,clamp(uv-vec2(fringe,0.),0.,1.)).b);
          c*=mix(vec3(1.),vec3(.97,1.,.96)*(1.-.08*dot(uv-.5,uv-.5)),strength);
          gl_FragColor=vec4(c,1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`
    });
    this.scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2,2),this.material));
  }
  render(scene,camera,time,enabled,pixel=true,reduced=false) {
    const r=this.renderer;
    if ((!enabled && !pixel) || r.xr.isPresenting) { r.render(scene,camera); return; }
    r.getDrawingBufferSize(this.size);
    if (pixel) {const scale=Math.min(1,640/this.size.x);this.size.set(Math.max(1,Math.round(this.size.x*scale)),Math.max(1,Math.round(this.size.y*scale)));}
    if (this.target.width!==this.size.x || this.target.height!==this.size.y) this.target.setSize(this.size.x,this.size.y);
    this.material.uniforms.time.value=time;
    this.material.uniforms.strength.value=enabled ? (reduced?.25:1) : 0;
    r.setRenderTarget(this.target); r.render(scene,camera);
    r.setRenderTarget(null); r.render(this.scene,this.camera);
  }
}
