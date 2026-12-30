import { useContext, useEffect, useRef, useState } from "react";
import { BundleTools } from "./Bundles";
import { invoke } from "@tauri-apps/api/core";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

type Props = { id: number; path: string; wireframe: boolean; onError: (message: string) => void };

export default function ModelView({ id, path, wireframe, onError }: Props) {
  const { archive, game, localTextures, texture } = useContext(BundleTools)!;
  const [textures, setTextures] = useState<string[]>([]);
  const [textureError, setTextureError] = useState("");
  const folder = path.slice(0,path.lastIndexOf("/")+1).toLowerCase().replace(/^materials\//, "");
  const related = [...new Set([...localTextures.filter(p => folder && p.toLowerCase().replace(/^materials\//, "").startsWith(folder)), ...textures])];
  useEffect(() => {
    let stale = false;
    setTextureError("");
    setTextures([]);
    invoke<string[]>("model_textures",{model:path,path:archive ?? null,game:game ?? null})
      .then(rows => { if (!stale) setTextures(rows); })
      .catch(e => { if (!stale) setTextureError(String(e)); });
    return () => { stale = true; };
  }, [path,archive,game]);
  const box = useRef<HTMLDivElement>(null);
  const material = useRef<THREE.MeshStandardMaterial | null>(null);
  const [stats, setStats] = useState("Загрузка модели…");

  useEffect(() => {
    const node = box.current;
    if (!node) return;
    let stale = false;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.domElement.className = "absolute inset-0";
    node.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 1000);
    const controls = new OrbitControls(camera, renderer.domElement);
    const surface = new THREE.MeshStandardMaterial({
      color: 0xb8b8c0,
      roughness: 0.65,
      side: THREE.DoubleSide,
      wireframe,
    });
    material.current = surface;

    // Студийный свет: заполняющий, основной и контровой.
    const key = new THREE.DirectionalLight(0xffffff, 2);
    key.position.set(3, 5, 4);
    const rim = new THREE.DirectionalLight(0x8899ff, 1);
    rim.position.set(-4, 2, -3);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x333344, 1.5), key, rim);

    const resize = () => {
      const { clientWidth: w, clientHeight: h } = node;
      if (!w || !h) return;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(node);
    resize();
    renderer.setAnimationLoop(() => renderer.render(scene, camera));

    invoke<ArrayBuffer>("model_glb", { id })
      .then((buffer) => new GLTFLoader().parseAsync(buffer, ""))
      .then((gltf) => {
        if (stale) return;
        let vertices = 0;
        let triangles = 0;
        let meshes = 0;
        gltf.scene.traverse((object) => {
          if (!(object instanceof THREE.Mesh)) return;
          const geometry: THREE.BufferGeometry = object.geometry;
          if (!geometry.attributes.normal) geometry.computeVertexNormals();
          object.material = surface;
          vertices += geometry.attributes.position.count;
          triangles += (geometry.index?.count ?? geometry.attributes.position.count) / 3;
          meshes++;
        });
        if (!meshes) throw new Error("в модели нет отображаемой геометрии");

        const bounds = new THREE.Box3().setFromObject(gltf.scene);
        const center = bounds.getCenter(new THREE.Vector3());
        const radius = bounds.getSize(new THREE.Vector3()).length() / 2 || 1;
        const half = THREE.MathUtils.degToRad(camera.fov / 2);
        const distance = (radius / Math.sin(half) / Math.min(1, camera.aspect)) * 1.1;
        camera.near = radius / 100;
        camera.far = radius * 100;
        camera.position.copy(center).addScaledVector(new THREE.Vector3(0.6, 0.35, 1).normalize(), distance);
        camera.updateProjectionMatrix();
        controls.target.copy(center);
        controls.update();

        const grid = new THREE.GridHelper(radius * 4, 20, 0x555555, 0x333333);
        grid.position.set(center.x, bounds.min.y, center.z);
        scene.add(gltf.scene, grid);
        setStats(
          `Вершин: ${vertices.toLocaleString("ru")}, треугольников: ${triangles.toLocaleString("ru")}, частей: ${meshes}`,
        );
      })
      .catch((e) => !stale && onError(String(e)));

    return () => {
      stale = true;
      renderer.setAnimationLoop(null);
      observer.disconnect();
      controls.dispose();
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh) object.geometry.dispose();
      });
      surface.dispose();
      renderer.dispose();
      renderer.forceContextLoss(); // браузер ограничивает число WebGL-контекстов
      renderer.domElement.remove();
    };
  }, [id]);

  useEffect(() => {
    if (material.current) material.current.wireframe = wireframe;
  }, [wireframe]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={box} className="relative min-h-0 flex-1 overflow-hidden bg-[radial-gradient(ellipse,#292f40,transparent)]" />
      <p title={stats} className="border-t border-line bg-panel px-3 py-2 text-center text-xs text-muted">
        {stats.startsWith("Загрузка") ? stats : "Перетаскивайте мышью для вращения · Колесо — масштаб"}
      </p>
      <details className="max-h-[34%] overflow-auto border-t border-line p-3">
        <summary className="font-medium">Текстуры этой модели · {related.length}</summary>
        <p className="my-2 text-xs text-muted">{textureError || (related.length ? "Из папок модели и материалов. Нажмите, чтобы открыть редактор." : "В папках модели и материалов нет текстур.")}</p>
        <div className="grid grid-cols-2 gap-1">
          {related.map(p => <button key={p} title={p} onClick={() => texture(p)}
            className="truncate rounded-lg bg-white/5 px-3 py-2 text-left text-xs hover:text-accent-hover">{p.split("/").pop()}</button>)}
        </div>
      </details>
    </div>
  );
}
