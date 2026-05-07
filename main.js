import * as THREE from 'three';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';

// --- 1. INTERFAZ DE USUARIO ---
const style = document.createElement('style');
style.innerHTML = `
    #game-ui { position: fixed; top: 20px; left: 50%; transform: translateX(-50%); color: white; 
               font-family: 'Courier New', monospace; font-size: 20px; text-shadow: 2px 2px 4px #000; 
               pointer-events: none; text-align: center; z-index: 100; }
    #timer { position: fixed; top: 20px; right: 20px; color: #00ff00; font-family: monospace; font-size: 24px; 
             background: rgba(0,0,0,0.5); padding: 5px 10px; border-radius: 5px; }
    #crosshair { position: fixed; top: 50%; left: 50%; width: 6px; height: 6px; background: white; 
                 border-radius: 50%; transform: translate(-50%, -50%); pointer-events: none; 
                 transition: all 0.1s ease; border: 1px solid rgba(0,0,0,0.5); z-index: 200; }
    #interact-msg { position: fixed; bottom: 40%; left: 50%; transform: translateX(-50%); 
                    color: #00ff00; font-family: sans-serif; font-weight: bold; 
                    text-shadow: 2px 2px 4px #000; display: none; z-index: 100; }
    .notif { background: rgba(0, 0, 0, 0.7); padding: 10px 20px; border-radius: 5px; 
             margin-bottom: 10px; border: 1px solid #444; animation: fadeOut 4s forwards; }
    @keyframes fadeOut { 0% { opacity: 1; } 80% { opacity: 1; } 100% { opacity: 0; } }
`;
document.head.appendChild(style);

const uiContainer = document.createElement('div');
uiContainer.id = 'game-ui';
document.body.appendChild(uiContainer);

const timerDisplay = document.createElement('div');
timerDisplay.id = 'timer';
timerDisplay.innerText = '00:00';
document.body.appendChild(timerDisplay);

const crosshair = document.createElement('div');
crosshair.id = 'crosshair';
document.body.appendChild(crosshair);

const interactMsg = document.createElement('div');
interactMsg.id = 'interact-msg';
interactMsg.innerText = '[ E ] INTERACTUAR';
document.body.appendChild(interactMsg);

function showNotification(message, color = "rgba(255, 0, 0, 0.6)") {
    const div = document.createElement('div');
    div.className = 'notif';
    div.style.background = color;
    div.innerText = message;
    uiContainer.appendChild(div);
    setTimeout(() => div.remove(), 4000);
}

// --- 2. ESCENA Y CONFIGURACIÓN ---
const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x050508, 0.02);

const camera = new THREE.PerspectiveCamera(105, window.innerWidth / window.innerHeight, 0.1, 1000);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);

// MEJORA: Sombras suaves para mimetización
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap; 
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);

// Carga de HDR
new RGBELoader().load('contenido/HDR/moonless_golf_2k.hdr', (texture) => {
    texture.mapping = THREE.EquirectangularReflectionMapping;
    scene.background = texture;
    scene.environment = texture;
});

// --- 3. ESTADO Y FÍSICAS ---
const objectsToCollide = [];
const interactiveItems = [];
const raycaster = new THREE.Raycaster();
const MAP_SIZE = 220;
const halfSize = MAP_SIZE / 2;
const keys = {};
const clock = new THREE.Clock();

let verticalVelocity = 0;
let canJump = false;
const GRAVITY = 0.015;
const JUMP_FORCE = 0.35;
let currentHeight = 1.7;

let switchesActivated = 0;
const TOTAL_SWITCHES = 3;
let gameActive = true;
let startTime = Date.now();

// --- 4. CARGA DE MODELOS ---
const gltfLoader = new GLTFLoader();
const fbxLoader = new FBXLoader();

const enemies = [];
function fadeEnemyAnim(enemy, name) {
    if (enemy.animations[name] && enemy.currentAction !== enemy.animations[name]) {
        const prev = enemy.currentAction;
        enemy.currentAction = enemy.animations[name];
        if (prev) prev.fadeOut(0.5);
        enemy.currentAction.reset().fadeIn(0.5).play();
    }
}

function createEnemy() {
    fbxLoader.load('contenido/animaciones/Zombie Idle.fbx', (fbx) => {
        const enemy = {
            model: fbx,
            mixer: new THREE.AnimationMixer(fbx),
            animations: {},
            currentAction: null
        };
        fbx.scale.set(0.015, 0.015, 0.015);
        fbx.position.set((Math.random() - 0.5) * (MAP_SIZE - 40), 0, (Math.random() - 0.5) * (MAP_SIZE - 40));
        
        // MEJORA: Enemigos proyectan sombras
        fbx.traverse(n => { if (n.isMesh) n.castShadow = true; });
        scene.add(fbx);

        enemy.animations['idle'] = enemy.mixer.clipAction(fbx.animations[0]);
        fbxLoader.load('contenido/animaciones/caminar.fbx', (anim) => {
            enemy.animations['walk'] = enemy.mixer.clipAction(anim.animations[0]);
            fbxLoader.load('contenido/animaciones/correr.fbx', (animRun) => {
                enemy.animations['run'] = enemy.mixer.clipAction(animRun.animations[0]);
                enemy.currentAction = enemy.animations['idle'];
                enemy.currentAction.play();
                enemies.push(enemy);
            });
        });
    });
}
for(let i = 0; i < 4; i++) createEnemy();

// Edificios
const buildingFiles = ['4Story.glb', '2Story_Sidehouse.glb', '6Story_Stack.glb', '3Story_Small.glb'];
for (let x = -halfSize; x <= halfSize; x += 22) {
    for (let z = -halfSize; z <= halfSize; z += 22) {
        if (Math.abs(x) < 20 && Math.abs(z) < 20) continue;
        if (Math.random() > 0.4) {
            const file = buildingFiles[Math.floor(Math.random() * buildingFiles.length)];
            gltfLoader.load(`contenido/texture building/${file}`, (gltf) => {
                const model = gltf.scene;
                model.position.set(x + (Math.random() * 5), 0, z);
                model.rotation.y = (Math.floor(Math.random() * 4) * Math.PI) / 2;
                model.scale.set(3, 3, 3);
                // MEJORA: Edificios proyectan y reciben sombras
                model.traverse(n => { if (n.isMesh) { n.castShadow = true; n.receiveShadow = true; objectsToCollide.push(n); }});
                scene.add(model);
            });
        }
    }
}

// --- 5. ILUMINACIÓN Y MIMETIZACIÓN ---
const ambient = new THREE.AmbientLight(0x404040, 0.1);
scene.add(ambient);

// MEJORA: Linterna configurada para generar sombras de alta calidad
const flashlight = new THREE.SpotLight(0xffffff, 180, 75, Math.PI / 2.5, 0.5, 1);
flashlight.castShadow = true;
flashlight.shadow.mapSize.width = 2048;
flashlight.shadow.mapSize.height = 2048;
flashlight.shadow.bias = -0.0001; 
scene.add(flashlight, flashlight.target);

// --- 6. SUELO TEXTURIZADO (Clave para mimetizar) ---
const texLoader = new THREE.TextureLoader();
const floorTex = texLoader.load('contenido/texture building/textures/asfalto.jpg'); // Cambia a tu ruta real
floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping;
floorTex.repeat.set(60, 60);

const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(MAP_SIZE + 200, MAP_SIZE + 200),
    new THREE.MeshStandardMaterial({ map: floorTex, color: 0x111111, roughness: 0.8 })
);
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true; // Recibe las sombras de edificios y enemigos
scene.add(floor);

// MEJORA: Falsa sombra de contacto para el jugador (mimetización en 1ra persona)
const contactShadowGeo = new THREE.CircleGeometry(0.8, 32);
const contactShadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.5 });
const contactShadow = new THREE.Mesh(contactShadowGeo, contactShadowMat);
contactShadow.rotation.x = -Math.PI / 2;
contactShadow.position.y = 0.02;
scene.add(contactShadow);

// --- 7. INTERACTIVOS ---
function createInteractivePole(x, z, type) {
    const group = new THREE.Group();
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 2.5), new THREE.MeshStandardMaterial({ color: 0x333333 }));
    const partGeo = (type === 'escape') ? new THREE.BoxGeometry(0.7, 0.7, 0.7) : new THREE.SphereGeometry(0.4);
    const partMat = new THREE.MeshStandardMaterial({ color: 0xff0000, emissive: 0x880000 });
    const part = new THREE.Mesh(partGeo, partMat);
    part.position.y = 1.4;
    part.userData = { type: type, activated: false };
    group.add(post, part);
    group.position.set(x, 0, z);
    // Interactivos también proyectan sombra
    group.traverse(n => { if(n.isMesh) n.castShadow = true; });
    interactiveItems.push(part);
    scene.add(group);
}
for(let i=0; i < TOTAL_SWITCHES; i++) createInteractivePole((Math.random()-0.5)*MAP_SIZE*0.8, (Math.random()-0.5)*MAP_SIZE*0.8, 'switch');
createInteractivePole(0, -halfSize + 10, 'escape');

// --- 8. CONTROLES Y LÓGICA ---
const controls = new PointerLockControls(camera, document.body);
document.body.addEventListener('click', () => controls.lock());

document.addEventListener('keydown', (e) => {
    keys[e.code] = true;
    if (e.code === 'Space' && canJump && gameActive) { verticalVelocity = JUMP_FORCE; canJump = false; }
    if (e.code === 'KeyE' && gameActive) {
        raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
        const hits = raycaster.intersectObjects(interactiveItems);
        if (hits.length > 0 && hits[0].distance < 7) {
            const target = hits[0].object;
            if (target.userData.type === 'switch' && !target.userData.activated) {
                target.userData.activated = true;
                target.material.color.set(0x00ff00);
                switchesActivated++;
                showNotification(`Interruptor activado (${switchesActivated}/${TOTAL_SWITCHES})`, "rgba(0, 255, 0, 0.6)");
            }
            if (target.userData.type === 'escape' && switchesActivated >= TOTAL_SWITCHES) {
                gameActive = false; alert("¡ESCAPASTE!"); location.reload();
            }
        }
    }
});
document.addEventListener('keyup', (e) => keys[e.code] = false);

// --- 9. BUCLE DE ANIMACIÓN ---
function animate() {
    requestAnimationFrame(animate);
    const delta = clock.getDelta();

    if (controls.isLocked && gameActive) {
        const elapsed = Math.floor((Date.now() - startTime) / 1000);
        timerDisplay.innerText = `${Math.floor(elapsed / 60).toString().padStart(2, '0')}:${(elapsed % 60).toString().padStart(2, '0')}`;

        const oldPos = camera.position.clone();
        const isCrouching = keys['ShiftLeft'] || keys['ShiftRight'];
        const targetHeight = isCrouching ? 0.8 : 1.7;
        currentHeight = THREE.MathUtils.lerp(currentHeight, targetHeight, 0.15);
        
        camera.position.y += verticalVelocity;
        verticalVelocity -= GRAVITY;
        if (camera.position.y <= currentHeight) { camera.position.y = currentHeight; verticalVelocity = 0; canJump = true; }

        const speed = isCrouching ? 0.15 : 0.3;
        if (keys['KeyW']) controls.moveForward(speed);
        if (keys['KeyS']) controls.moveForward(-speed);
        if (keys['KeyA']) controls.moveRight(-speed);
        if (keys['KeyD']) controls.moveRight(speed);

        // Mover falsa sombra con la cámara
        contactShadow.position.x = camera.position.x;
        contactShadow.position.z = camera.position.z;

        // Colisiones
        if (Math.abs(camera.position.x) > halfSize - 2 || Math.abs(camera.position.z) > halfSize - 2) camera.position.copy(oldPos);
        const dir = new THREE.Vector3(); camera.getWorldDirection(dir);
        const horizontalRay = new THREE.Raycaster(camera.position, dir, 0, 2);
        if (horizontalRay.intersectObjects(objectsToCollide).length > 0) camera.position.copy(oldPos);

        // IA Enemigos
        enemies.forEach(enemy => {
            enemy.mixer.update(delta);
            const dist = enemy.model.position.distanceTo(camera.position);
            if (dist < 25) {
                enemy.model.lookAt(camera.position.x, 0, camera.position.z);
                enemy.model.translateZ(0.12);
                fadeEnemyAnim(enemy, 'run');
                if (dist < 2.2) { showNotification("HAS MUERTO"); location.reload(); }
            } else {
                fadeEnemyAnim(enemy, 'idle');
            }
        });

        // Interfaz y Luz
        raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
        const interHits = raycaster.intersectObjects(interactiveItems);
        crosshair.style.background = (interHits.length > 0 && interHits[0].distance < 7) ? '#00ff00' : 'white';
        interactMsg.style.display = (interHits.length > 0 && interHits[0].distance < 7) ? 'block' : 'none';

        flashlight.position.copy(camera.position);
        flashlight.target.position.copy(camera.position).add(dir);
    }
    renderer.render(scene, camera);
}
animate();

window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
});