/**
 * scene3d.js — Three.js scene: warm dark workbench, soft lighting with
 * shadows, damped OrbitControls (touch friendly), and raycast helpers.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { makeCanvasTexture } from './board.js';

export class Scene3D {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    // Keep close-up component detail on phones without asking a 3x-density
    // display to shade nine times as many pixels every frame.
    const mobile = window.matchMedia('(max-width: 820px)').matches;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, mobile ? 1.75 : 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x191512);
    this.scene.fog = new THREE.Fog(0x191512, 34, 70);

    this.camera = new THREE.PerspectiveCamera(46, 1, 0.1, 120);
    this.camera.position.set(7.5, 9.5, 11);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.set(0.4, 0.7, -0.8);
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.minDistance = 2.5;
    this.controls.maxDistance = 42;
    // one finger orbit, two finger dolly+pan (defaults are exactly this)
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };

    this._buildWorkbench();
    this._buildLights();

    this.raycaster = new THREE.Raycaster();
    this._pointerNdc = new THREE.Vector2();

    this.resize();
    window.addEventListener('resize', () => this.resize());
    window.visualViewport?.addEventListener('resize', () => this.resize());
    window.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 120));
  }

  _buildWorkbench() {
    const woodTex = makeCanvasTexture(512, 512, (ctx, W, H) => {
      ctx.fillStyle = '#2b2119';
      ctx.fillRect(0, 0, W, H);
      // wood-ish streaks
      for (let i = 0; i < 90; i++) {
        const y = Math.random() * H;
        ctx.strokeStyle = `rgba(${60 + Math.random() * 30 | 0},${40 + Math.random() * 20 | 0},${25 + Math.random() * 12 | 0},${0.12 + Math.random() * 0.15})`;
        ctx.lineWidth = 1 + Math.random() * 3;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.bezierCurveTo(W * 0.3, y + (Math.random() - 0.5) * 24, W * 0.7, y + (Math.random() - 0.5) * 24, W, y);
        ctx.stroke();
      }
      // speckle
      ctx.fillStyle = 'rgba(0,0,0,0.15)';
      for (let i = 0; i < 1200; i++) ctx.fillRect(Math.random() * W, Math.random() * H, 1.5, 1.5);
    });
    woodTex.wrapS = woodTex.wrapT = THREE.RepeatWrapping;
    woodTex.repeat.set(4, 4);
    const bench = new THREE.Mesh(
      new THREE.PlaneGeometry(80, 80),
      new THREE.MeshStandardMaterial({ map: woodTex, color: 0xa0856c, roughness: 0.85, metalness: 0.02 })
    );
    bench.rotation.x = -Math.PI / 2;
    bench.receiveShadow = true;
    this.scene.add(bench);

    // subtle grid
    const grid = new THREE.GridHelper(80, 80, 0x3a2f24, 0x2a211a);
    grid.position.y = 0.005;
    grid.material.transparent = true;
    grid.material.opacity = 0.35;
    this.scene.add(grid);
  }

  _buildLights() {
    const ambient = new THREE.AmbientLight(0xffe8cf, 0.35);
    this.scene.add(ambient);

    const key = new THREE.DirectionalLight(0xffe0b8, 1.6);
    key.position.set(8, 14, 6);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -14;
    key.shadow.camera.right = 14;
    key.shadow.camera.top = 14;
    key.shadow.camera.bottom = -14;
    key.shadow.camera.far = 40;
    key.shadow.bias = -0.0005;
    this.scene.add(key);

    const fill = new THREE.DirectionalLight(0xcfd8e8, 0.35);
    fill.position.set(-9, 7, -4);
    this.scene.add(fill);

    // warm desk lamp glow from above
    const spot = new THREE.SpotLight(0xffd9a0, 0.7, 40, Math.PI / 5, 0.5, 1.2);
    spot.position.set(-3, 16, 8);
    spot.target.position.set(0, 0, 0);
    this.scene.add(spot, spot.target);
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Set raycaster from client (mouse/touch) coordinates. */
  rayFromClient(x, y) {
    this._pointerNdc.set((x / window.innerWidth) * 2 - 1, -(y / window.innerHeight) * 2 + 1);
    this.raycaster.setFromCamera(this._pointerNdc, this.camera);
    return this.raycaster;
  }

  /** First hit of the ray at (x, y) against objects (recursive). */
  pick(x, y, objects) {
    const ray = this.rayFromClient(x, y);
    const hits = ray.intersectObjects(objects, true);
    return hits.length ? hits[0] : null;
  }

  render() {
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
