// === Smart Desk Simulation (V1/V2/V3/V4) ===
(function () {
    const DV = window.DeskVersions;
    const CFG = {
        deskW: 0.8, deskD: 0.5, deskH: 0.7,
        topThick: 0.03, legR: 0.02,
        deskMass: 8, objMass: 3,
        objX: 0, objZ: 0,
        liftHeight: 0.15, liftDuration: 0.4, holdDuration: 1.0,
        collisionDist: 0.08,
        cwMass: 3, cwX: 0, cwZ: 0  // counterweight
    };
    let currentVersion = 'v1';
    let cwGroup = null, cwBlock = null, cwRailX = null, cwRailZ = null;
    let cwAnimTarget = null;
    let safetyEnabled = true;
    // Tipping physics state
    let tipState = null; // {pivotPt, axis, omega, theta, totalMass, torqueArm, Ieff, maxTheta}

    function legPositions() { return DV.getLegs(currentVersion, CFG.deskW, CFG.deskD); }

    // --- Sound Engine (Web Audio API) ---
    let audioCtx = null;
    function ensureAudio() {
        if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        return audioCtx;
    }
    function playActuatorSound(direction) {
        // direction: 'up' or 'down'
        try {
            const ctx = ensureAudio();
            const dur = direction === 'up' ? 0.35 : 0.3;
            const now = ctx.currentTime;
            // Motor whir (sawtooth oscillator)
            const osc = ctx.createOscillator();
            osc.type = 'sawtooth';
            osc.frequency.setValueAtTime(340, now);
            // Mechanical buzz (square wave)
            const buzz = ctx.createOscillator();
            buzz.type = 'square';
            buzz.frequency.setValueAtTime(120, now);
            // Gain envelopes
            const gain1 = ctx.createGain();
            gain1.gain.setValueAtTime(0, now);
            gain1.gain.linearRampToValueAtTime(0.06, now + 0.02);
            gain1.gain.setValueAtTime(0.06, now + dur - 0.05);
            gain1.gain.linearRampToValueAtTime(0, now + dur);
            const gain2 = ctx.createGain();
            gain2.gain.setValueAtTime(0, now);
            gain2.gain.linearRampToValueAtTime(0.03, now + 0.02);
            gain2.gain.linearRampToValueAtTime(0, now + dur);
            // Filter for realism
            const filt = ctx.createBiquadFilter();
            filt.type = 'lowpass'; filt.frequency.value = 800;
            osc.connect(gain1); gain1.connect(filt);
            buzz.connect(gain2); gain2.connect(filt);
            filt.connect(ctx.destination);
            osc.start(now); osc.stop(now + dur);
            buzz.start(now); buzz.stop(now + dur);
        } catch(e) {}
    }

    // --- Three.js Setup ---
    const container = document.getElementById('container-3d');
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xdce6f0);
    scene.fog = new THREE.Fog(0xdce6f0, 5, 15);
    const camera = new THREE.PerspectiveCamera(50, 1, 0.01, 50);
    camera.position.set(1.2, 1.0, 1.2);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);
    const controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.target.set(0, CFG.deskH / 2, 0);
    controls.update();

    // Lights
    scene.add(new THREE.AmbientLight(0xffffff, 0.7));
    const dirLight = new THREE.DirectionalLight(0xffffff, 1.0);
    dirLight.position.set(2, 4, 3); dirLight.castShadow = true;
    dirLight.shadow.mapSize.set(1024, 1024);
    scene.add(dirLight);
    const ptLight = new THREE.PointLight(0x3a86ff, 0.3, 5);
    ptLight.position.set(-1, 2, 1); scene.add(ptLight);

    // Ground + Grid
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(6, 6),
        new THREE.MeshStandardMaterial({ color: 0xc8cdd5, roughness: 0.8 }));
    ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
    const grid = new THREE.GridHelper(4, 20, 0x999999, 0xbbbbbb);
    grid.position.y = 0.001; scene.add(grid);

    // Materials
    const matDeskTop = new THREE.MeshStandardMaterial({ color: 0xa08060, roughness: 0.4, metalness: 0.05, transparent: true, opacity: 0.7 });
    const matLeg = new THREE.MeshStandardMaterial({ color: 0x555566, roughness: 0.3, metalness: 0.7 });
    const matExtra = new THREE.MeshStandardMaterial({ color: 0xff8800, roughness: 0.3, metalness: 0.5 });
    const matObj = new THREE.MeshStandardMaterial({ color: 0xffbe0b, roughness: 0.4, metalness: 0.2 });
    const matCog = new THREE.MeshStandardMaterial({ color: 0xff006e, emissive: 0xff006e, emissiveIntensity: 0.5 });
    const matActuator = new THREE.MeshStandardMaterial({ color: 0x3a86ff, roughness: 0.3, metalness: 0.8 });
    const matTape = new THREE.MeshStandardMaterial({ color: 0xd0d0d8, roughness: 0.15, metalness: 0.95 }); // 은색 전도성 테이프

    // --- Desk Group ---
    const deskGroup = new THREE.Group(); scene.add(deskGroup);
    let topMesh, objMesh, cogMesh, cogRing, cogLine;
    const legGroups = [];
    let polyMesh = null, polyEdge = null;

    function buildDesk() {
        while (deskGroup.children.length) deskGroup.remove(deskGroup.children[0]);
        if (cwGroup) { scene.remove(cwGroup); cwGroup = null; }
        legGroups.length = 0;
        const lp = legPositions();

        // Table top
        topMesh = new THREE.Mesh(new THREE.BoxGeometry(CFG.deskW, CFG.topThick, CFG.deskD), matDeskTop);
        topMesh.position.y = CFG.deskH; topMesh.castShadow = true; topMesh.receiveShadow = true;
        deskGroup.add(topMesh);

        // Edge frame
        const edgeMat = new THREE.MeshStandardMaterial({ color: 0x665544, roughness: 0.5 });
        const ew = 0.015;
        [-CFG.deskD/2, CFG.deskD/2].forEach(z => {
            const m = new THREE.Mesh(new THREE.BoxGeometry(CFG.deskW, ew, ew), edgeMat);
            m.position.set(0, CFG.deskH - CFG.topThick/2, z); deskGroup.add(m);
        });
        [-CFG.deskW/2, CFG.deskW/2].forEach(x => {
            const m = new THREE.Mesh(new THREE.BoxGeometry(ew, ew, CFG.deskD), edgeMat);
            m.position.set(x, CFG.deskH - CFG.topThick/2, 0); deskGroup.add(m);
        });

        // Legs
        lp.forEach((p, i) => {
            const grp = new THREE.Group();
            grp.userData = { baseY: 0, idx: i, lifted: false, liftPhase: 0, liftTime: 0 };
            const legH = CFG.deskH - CFG.topThick/2;
            const isExtra = p.type === 'extra';
            const r = isExtra ? CFG.legR * 0.8 : CFG.legR;
            const leg = new THREE.Mesh(new THREE.CylinderGeometry(r, r, legH, 12), isExtra ? matExtra : matLeg);
            leg.position.y = legH/2; leg.castShadow = true; grp.add(leg);

            const actH = 0.08;
            const act = new THREE.Mesh(new THREE.CylinderGeometry(r*1.8, r*1.8, actH, 12), matActuator);
            act.position.y = actH/2; grp.add(act);

            // V5: 은색 전도성 테이프 슬리브
            if (currentVersion === 'v5') {
                const tapeH = 0.06;
                const tape = new THREE.Mesh(new THREE.CylinderGeometry(r*1.85, r*1.85, tapeH, 16, 1, true), matTape);
                tape.position.y = actH + tapeH/2; grp.add(tape);
            }

            const lcMat = new THREE.MeshStandardMaterial({
                color: isExtra ? 0xff8800 : 0x4ade80,
                emissive: isExtra ? 0xff8800 : 0x4ade80, emissiveIntensity: 0.3
            });
            const lc = new THREE.Mesh(new THREE.CylinderGeometry(r*2.2, r*2.2, 0.01, 16), lcMat);
            lc.position.y = 0.005; grp.add(lc);

            grp.position.set(p.x, 0, p.z);
            deskGroup.add(grp); legGroups.push(grp);
        });

        // Object on desk
        objMesh = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.08, 0.08), matObj);
        objMesh.position.set(CFG.objX, CFG.deskH + CFG.topThick/2 + 0.04, CFG.objZ);
        objMesh.castShadow = true; deskGroup.add(objMesh);

        // CoG marker
        cogMesh = new THREE.Mesh(new THREE.SphereGeometry(0.02, 16, 16), matCog);
        cogMesh.position.y = 0.02; scene.add(cogMesh);
        const ringMat = new THREE.MeshBasicMaterial({ color: 0xff006e, side: THREE.DoubleSide, transparent: true, opacity: 0.6 });
        cogRing = new THREE.Mesh(new THREE.RingGeometry(0.03, 0.045, 32), ringMat);
        cogRing.rotation.x = -Math.PI/2; cogRing.position.y = 0.015; scene.add(cogRing);
        cogLine = new THREE.Line(
            new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0,0,0), new THREE.Vector3(0, CFG.deskH+0.1, 0)]),
            new THREE.LineBasicMaterial({ color: 0xff006e, transparent: true, opacity: 0.4 })
        ); scene.add(cogLine);

        buildLoadcellUI(lp);
        // --- Counterweight Gantry (V4) ---
        if (currentVersion === 'v4') buildCounterweight();
    }
    buildDesk();

    function buildCounterweight() {
        cwGroup = new THREE.Group();
        const railY = CFG.deskH - CFG.topThick - 0.02;
        const matRail = new THREE.MeshStandardMaterial({color:0x888899, roughness:0.3, metalness:0.8});
        const matCW = new THREE.MeshStandardMaterial({color:0xcc0000, roughness:0.3, metalness:0.4, emissive:0xcc0000, emissiveIntensity:0.3});
        // X-axis rails (2 parallel)
        const rLen = CFG.deskW - 0.08;
        [-CFG.deskD/2+0.06, CFG.deskD/2-0.06].forEach(z => {
            const r = new THREE.Mesh(new THREE.BoxGeometry(rLen, 0.008, 0.012), matRail);
            r.position.set(0, railY, z); cwGroup.add(r);
        });
        // Z-axis rail (moves along X)
        cwRailZ = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.008, CFG.deskD-0.08), matRail);
        cwRailZ.position.set(CFG.cwX, railY, 0); cwGroup.add(cwRailZ);
        // Counterweight block
        cwBlock = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.04, 0.06), matCW);
        cwBlock.position.set(CFG.cwX, railY - 0.02, CFG.cwZ);
        cwBlock.castShadow = true; cwGroup.add(cwBlock);
        scene.add(cwGroup);
    }

    // --- Loadcell UI ---
    function buildLoadcellUI(lp) {
        const grid = document.getElementById('loadcell-grid');
        grid.innerHTML = '';
        lp.forEach((p, i) => {
            const card = document.createElement('div');
            card.className = 'loadcell-card'; card.id = `lc-${i}`;
            card.innerHTML = `<div class="lc-label">다리 ${p.label} ${p.type==='extra'?'(추가)':''}</div>
                <div class="lc-value" id="lc-val-${i}">0.00 kg</div>
                <div class="lc-bar"><div class="lc-bar-fill" id="lc-bar-${i}"></div></div>`;
            grid.appendChild(card);
        });
    }

    // --- Approach Object (Broom / V5 objects) ---
    const broomGroup = new THREE.Group();
    const broomPivot = new THREE.Group();
    let approachType = 'broom';
    const broomHandle = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.012, 0.5, 8),
        new THREE.MeshStandardMaterial({ color: 0xcc8844, roughness: 0.6 }));
    broomHandle.position.set(0, 0.25, 0);
    const broomHead = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.025, 0.035),
        new THREE.MeshStandardMaterial({ color: 0x886633, roughness: 0.8 }));
    broomHead.position.set(0, 0.0125, 0);
    const bristles = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.015, 0.025),
        new THREE.MeshStandardMaterial({ color: 0x554422, roughness: 0.9 }));
    bristles.position.set(0, 0.002, 0);
    broomPivot.add(broomHandle, broomHead, bristles);
    broomPivot.rotation.z = Math.PI / 7;
    broomGroup.add(broomPivot);
    broomGroup.position.set(-0.6, 0, 0.3);
    scene.add(broomGroup);
    const broomIndicator = new THREE.Mesh(new THREE.RingGeometry(0.06, 0.08, 24),
        new THREE.MeshBasicMaterial({ color: 0xcc8844, side: THREE.DoubleSide, transparent: true, opacity: 0.5 }));
    broomIndicator.rotation.x = -Math.PI/2; broomIndicator.position.y = 0.002;
    broomGroup.add(broomIndicator);

    // V5 로봇청소기 / 빗자루 교체
    function buildApproachObject(type) {
        while (broomPivot.children.length) broomPivot.remove(broomPivot.children[0]);
        approachType = type;
        broomGroup.rotation.y = 0;
        if (type === 'vacuum') {
            const body = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.04, 24),
                new THREE.MeshStandardMaterial({color:0x2a2a2a, roughness:0.3, metalness:0.6}));
            body.position.set(0, 0.02, 0); broomPivot.add(body);
            // 상단 범퍼
            const top = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.015, 24),
                new THREE.MeshStandardMaterial({color:0x3a3a3a, roughness:0.4}));
            top.position.set(0, 0.045, 0); broomPivot.add(top);
            // LED 버튼
            const led = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.008, 12),
                new THREE.MeshStandardMaterial({color:0x00cc66, emissive:0x00cc66, emissiveIntensity:0.8}));
            led.position.set(0, 0.055, 0); broomPivot.add(led);
            // 전면 범퍼 바 (세미원)
            const bumper = new THREE.Mesh(
                new THREE.TorusGeometry(0.1, 0.008, 8, 24, Math.PI),
                new THREE.MeshStandardMaterial({color:0x555555, roughness:0.5}));
            bumper.rotation.x = -Math.PI/2; bumper.position.set(0, 0.02, 0); broomPivot.add(bumper);
            broomPivot.rotation.z = 0;
            broomIndicator.material.color.setHex(0x00cc66);
        } else {
            broomPivot.add(broomHandle, broomHead, bristles);
            broomPivot.rotation.z = Math.PI / 7;
            broomIndicator.material.color.setHex(0xcc8844);
        }
    }

    // V5 접근 감지 링 (각 다리에 표시)
    let proximityRings = [];
    function buildProximityRings() {
        proximityRings.forEach(r => scene.remove(r));
        proximityRings = [];
        if (currentVersion !== 'v5') return;
        const lp = legPositions();
        lp.forEach(p => {
            const ring = new THREE.Mesh(new THREE.RingGeometry(0.04, 0.055, 24),
                new THREE.MeshBasicMaterial({color:0x00ffaa, side:THREE.DoubleSide, transparent:true, opacity:0.15}));
            ring.rotation.x = -Math.PI/2; ring.position.set(p.x, 0.003, p.z);
            scene.add(ring); proximityRings.push(ring);
        });
    }

    // --- Support Polygon ---
    function updateSupportPoly(excludeIdxArr, isStable) {
        if (polyMesh) { scene.remove(polyMesh); polyMesh = null; }
        if (polyEdge) { scene.remove(polyEdge); polyEdge = null; }
        if (!excludeIdxArr || excludeIdxArr.length === 0) return;
        const lp = legPositions();
        const remaining = lp.filter((_, i) => !excludeIdxArr.includes(i));
        if (remaining.length < 3) return;
        const hull = DV.convexHull(remaining);
        if (hull.length < 3) return;
        const color = isStable ? 0x4ade80 : 0xff4444;

        // Triangulate hull (fan from first vertex)
        const verts = []; const indices = [];
        hull.forEach(p => verts.push(p.x, 0.006, p.z));
        for (let i = 1; i < hull.length - 1; i++) indices.push(0, i, i+1);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
        geo.setIndex(indices);
        geo.computeVertexNormals();
        polyMesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
            color, transparent: true, opacity: 0.25, side: THREE.DoubleSide }));
        scene.add(polyMesh);

        // Edge
        const edgePts = hull.map(p => new THREE.Vector3(p.x, 0.007, p.z));
        edgePts.push(edgePts[0].clone());
        polyEdge = new THREE.Line(new THREE.BufferGeometry().setFromPoints(edgePts),
            new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.7 }));
        scene.add(polyEdge);
    }

    // --- Physics ---
    function calcLoadCells() {
        const lp = legPositions();
        const W_desk = CFG.deskMass, W_obj = CFG.objMass;
        const W_cw = (currentVersion === 'v4') ? CFG.cwMass : 0;
        const totalW = W_desk + W_obj + W_cw;
        const cogX = (W_obj * CFG.objX + W_cw * CFG.cwX) / totalW;
        const cogZ = (W_obj * CFG.objZ + W_cw * CFG.cwZ) / totalW;
        const loads = DV.calcLoads(lp, cogX, cogZ, totalW);
        return { loads, cogX, cogZ, totalW };
    }

    function checkStability(excludeIdxArr) {
        const lp = legPositions();
        const { cogX, cogZ } = calcLoadCells();
        const remaining = lp.filter((_, i) => !excludeIdxArr.includes(i));
        if (remaining.length < 3) return false;
        const hull = DV.convexHull(remaining);
        return DV.pointInPolygon(cogX, cogZ, hull);
    }

    // --- UI ---
    function updateUI() {
        const lp = legPositions();
        const { loads, cogX, cogZ, totalW } = calcLoadCells();
        for (let i = 0; i < lp.length; i++) {
            const valEl = document.getElementById(`lc-val-${i}`);
            const barEl = document.getElementById(`lc-bar-${i}`);
            if (valEl) valEl.textContent = (loads[i]||0).toFixed(2) + ' kg';
            if (barEl) barEl.style.width = Math.min(100, (loads[i]||0)/totalW*200) + '%';
        }
        document.getElementById('total-weight').textContent = totalW.toFixed(2) + ' kg';
        document.getElementById('cog-x').textContent = cogX.toFixed(3);
        document.getElementById('cog-y').textContent = cogZ.toFixed(3);
        cogMesh.position.set(cogX, 0.02, cogZ);
        cogRing.position.set(cogX, 0.015, cogZ);
        cogLine.position.set(cogX, 0, cogZ);
        document.getElementById('info-overlay').innerHTML =
            `<div>📦 물체: (${CFG.objX.toFixed(2)}, ${CFG.objZ.toFixed(2)})</div>` +
            `<div>⊕ CoG: (${cogX.toFixed(3)}, ${cogZ.toFixed(3)})</div>` +
            `<div>⚖️ 총 하중: ${totalW.toFixed(1)} kg</div>` +
            `<div>🦵 다리: ${lp.length}개 (${currentVersion.toUpperCase()})</div>`;
    }

    // --- Drag Logic ---
    const raycaster = new THREE.Raycaster();
    const mouse = new THREE.Vector2();
    let dragTarget = null;
    const dragPlane = new THREE.Plane(new THREE.Vector3(0,1,0), 0);
    const BROOM_GRAB_RADIUS = 0.18;
    let hitCooldown = 0;
    function getDetectDist() { return currentVersion === 'v5' ? 0.2 : CFG.collisionDist; }


    function getMouseNDC(e) {
        const rect = renderer.domElement.getBoundingClientRect();
        mouse.x = ((e.clientX - rect.left)/rect.width)*2-1;
        mouse.y = -((e.clientY - rect.top)/rect.height)*2+1;
    }

    function getGroundPoint(e) {
        getMouseNDC(e);
        raycaster.setFromCamera(mouse, camera);
        const pt = new THREE.Vector3();
        const gndPlane = new THREE.Plane(new THREE.Vector3(0,1,0), 0);
        raycaster.ray.intersectPlane(gndPlane, pt);
        return pt;
    }

    function isNearBroom(e) {
        const pt = getGroundPoint(e);
        if (!pt) return false;
        const dx = pt.x - broomGroup.position.x;
        const dz = pt.z - broomGroup.position.z;
        return Math.sqrt(dx*dx + dz*dz) < BROOM_GRAB_RADIUS;
    }

    // 호버 하이라이트: 마우스가 빗자루 근처면 커서 + 글로우
    renderer.domElement.addEventListener('mousemove', (e) => {
        if (dragTarget) {
            handleDrag(e);
            return;
        }
        // 호버 감지
        if (isNearBroom(e)) {
            renderer.domElement.style.cursor = 'grab';
            broomIndicator.material.opacity = 0.8;
            broomIndicator.material.color.setHex(0xffaa00);
        } else {
            renderer.domElement.style.cursor = 'default';
            broomIndicator.material.opacity = 0.4;
            broomIndicator.material.color.setHex(0xcc8844);
        }
    });

    renderer.domElement.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        // 빗자루 proximity 선택 우선
        if (isNearBroom(e)) {
            dragTarget = 'broom'; controls.enabled = false;
            renderer.domElement.style.cursor = 'grabbing';
            e.preventDefault(); return;
        }
        // 물체 raycast
        getMouseNDC(e);
        raycaster.setFromCamera(mouse, camera);
        if (raycaster.intersectObject(objMesh).length > 0) {
            dragTarget = 'obj'; controls.enabled = false;
            dragPlane.set(new THREE.Vector3(0,1,0), -(CFG.deskH + CFG.topThick/2 + 0.04));
            e.preventDefault(); return;
        }
    });

    function handleDrag(e) {
        getMouseNDC(e);
        raycaster.setFromCamera(mouse, camera);

        if (dragTarget === 'obj') {
            const pt = new THREE.Vector3();
            raycaster.ray.intersectPlane(dragPlane, pt);
            if (!pt) return;
            const hw = CFG.deskW/2-0.08, hd = CFG.deskD/2-0.06;
            CFG.objX = Math.max(-hw, Math.min(hw, pt.x));
            CFG.objZ = Math.max(-hd, Math.min(hd, pt.z));
            objMesh.position.x = CFG.objX; objMesh.position.z = CFG.objZ;
            updateUI();
        } else if (dragTarget === 'broom') {
            const pt = getGroundPoint(e);
            if (!pt) return;

            broomGroup.position.x = pt.x; broomGroup.position.z = pt.z;
            const lp = legPositions();
            let nearIdx = -1, minDist = Infinity;
            for (let i = 0; i < lp.length; i++) {
                const dx = pt.x-lp[i].x, dz = pt.z-lp[i].z;
                const dist = Math.sqrt(dx*dx+dz*dz);
                if (dist < minDist) { minDist = dist; nearIdx = i; }
            }
            if (nearIdx >= 0 && approachType !== 'vacuum') {
                const t = lp[nearIdx];
                broomGroup.rotation.y = Math.atan2(t.x-pt.x, t.z-pt.z);
            }
            if (hitCooldown > 0) hitCooldown -= 1;
            const dd = getDetectDist();
            if (minDist < dd && hitCooldown <= 0) {
                hitLeg(nearIdx);
                hitCooldown = 15;
            }
            const prox = Math.max(0, 1-minDist/0.3);
            broomIndicator.material.opacity = 0.3+prox*0.5;
            broomIndicator.material.color.setHex(minDist < dd ? 0xff4444 : 0xffaa00);
        }
    }

    renderer.domElement.addEventListener('mouseup', () => {
        dragTarget = null; controls.enabled = true;
        renderer.domElement.style.cursor = 'default';
        broomIndicator.material.color.setHex(0xcc8844);
        broomIndicator.material.opacity = 0.4;
    });

    // --- Hit Leg ---
    let activeHit = -1;
    let cwPendingLeg = -1;

    function hitLeg(idx) {
        if (legGroups[idx].userData.lifted) return;
        for (const g of legGroups) if (g.userData.lifted) return;
        if (cwPendingLeg >= 0) return;
        if (tipState) return; // 넘어지는 중

        // V4 무게추 로직 — 안전장치 ON일 때만
        if (safetyEnabled && (currentVersion === 'v4' || currentVersion === 'v5')) {
            if (checkStability([idx])) {
                executeLift(idx);
                return;
            }
            const legs = legPositions();
            const hw = CFG.deskW/2-0.06, hd = CFG.deskD/2-0.06;
            cwAnimTarget = {
                x: Math.max(-hw, Math.min(hw, -legs[idx].x * 0.85)),
                z: Math.max(-hd, Math.min(hd, -legs[idx].z * 0.85))
            };
            cwPendingLeg = idx;
            activeHit = idx;
            updateSupportPoly([idx], false);
            document.getElementById('stability-status').className = 'stability-box idle';
            document.getElementById('stability-status').textContent = `🏋️ 불안정 → 무게추 이동 중... → 다리 ${legs[idx].label}`;
            document.getElementById('stability-detail').textContent = '무게추가 반대편으로 이동하여 무게중심을 보정합니다...';
            return;
        }
        executeLift(idx);
    }

    function executeLift(idx) {
        const liftedIndices = [idx];
        const stable = checkStability(liftedIndices);
        const lp = legPositions();
        activeHit = idx;
        updateSupportPoly(liftedIndices, stable);
        const statusEl = document.getElementById('stability-status');
        const detailEl = document.getElementById('stability-detail');
        const remaining = lp.filter((_,i) => i !== idx);
        const hull = DV.convexHull(remaining);
        const pn = hull.length === 3 ? '삼각형' : hull.length === 4 ? '사각형' : `${hull.length}각형`;

        if (stable) {
            statusEl.className = 'stability-box stable';
            statusEl.textContent = `✅ 다리 ${lp[idx].label} 들어올림 가능!`;
            detailEl.textContent = `무게중심이 기저면(${pn}) 안에 있습니다.`;
            const grp = legGroups[idx];
            grp.userData.lifted = true; grp.userData.liftPhase = 1; grp.userData.liftTime = 0;
            playActuatorSound('up');
            const card = document.getElementById(`lc-${idx}`);
            if (card) card.classList.add('lifted');
        } else if (!safetyEnabled) {
            // 안전장치 OFF → 강제 리프트 + 넘어짐 시작
            statusEl.className = 'stability-box unstable';
            statusEl.textContent = `⚠️ 불안정! 다리 ${lp[idx].label} 강제 리프트 → 넘어짐!`;
            detailEl.textContent = `안전장치 OFF: 무게중심이 기저면 밖 → 책상이 넘어집니다!`;
            const grp = legGroups[idx];
            grp.userData.lifted = true; grp.userData.liftPhase = 1; grp.userData.liftTime = 0;
            playActuatorSound('up');
            // 넘어짐 물리 초기화
            startTipping(idx, remaining, hull);
        } else {
            statusEl.className = 'stability-box unstable';
            statusEl.textContent = `❌ 다리 ${lp[idx].label} 들어올림 불가!`;
            detailEl.textContent = `무게중심이 기저면(${pn}) 밖입니다!`;
            setTimeout(() => {
                if (activeHit === idx) {
                    updateSupportPoly([], false);
                    statusEl.className = 'stability-box idle';
                    statusEl.textContent = '빗자루를 다리로 드래그하세요';
                    activeHit = -1;
                }
            }, 3000);
        }
    }

    // --- Tipping Physics ---
    function startTipping(liftedIdx, remaining, hull) {
        // CoG 위치
        const { cogX, cogZ, totalW } = calcLoadCells();
        // 가장 가까운 hull edge 찾기 → 넘어짐 축
        let minDist = Infinity, bestP1 = null, bestP2 = null;
        for (let i = 0; i < hull.length; i++) {
            const p1 = hull[i], p2 = hull[(i+1) % hull.length];
            const d = distPointToSegment(cogX, cogZ, p1.x, p1.z, p2.x, p2.z);
            if (d < minDist) { minDist = d; bestP1 = p1; bestP2 = p2; }
        }
        // Pivot = edge 중점, Axis = edge 방향
        const pivotPt = new THREE.Vector3((bestP1.x+bestP2.x)/2, 0, (bestP1.z+bestP2.z)/2);
        const edgeDir = new THREE.Vector3(bestP2.x-bestP1.x, 0, bestP2.z-bestP1.z).normalize();
        // CoG에서 pivot edge까지의 수직 거리 (토크 팔)
        const torqueArm = minDist;
        // CoG에서 pivot까지의 거리 (관성모멘트용)
        const cogToPivot = Math.sqrt(
            (cogX - pivotPt.x)**2 + CFG.deskH**2 + (cogZ - pivotPt.z)**2
        );
        // 유효 관성모멘트: I = m * r^2
        const Ieff = totalW * cogToPivot * cogToPivot;
        // CoG가 edge 기준 어느 쪽으로 떨어지는지 → 회전 방향
        const cogVec = new THREE.Vector3(cogX - pivotPt.x, 0, cogZ - pivotPt.z);
        const crossY = edgeDir.x * cogVec.z - edgeDir.z * cogVec.x;
        const rotSign = crossY > 0 ? 1 : -1;
        // 올려진 다리에서 tipping axis까지의 수직 거리 → 바닥 닿는 각도 계산
        const lp = legPositions();
        const liftedLeg = lp[liftedIdx];
        const legVec = new THREE.Vector3(liftedLeg.x - pivotPt.x, 0, liftedLeg.z - pivotPt.z);
        const legAlongAxis = legVec.dot(edgeDir);
        const legPerp = legVec.clone().sub(edgeDir.clone().multiplyScalar(legAlongAxis));
        const rPerp = legPerp.length(); // 올려진 다리 ~ tipping axis 수직거리
        // 올려진 다리 발이 바닥에 닿을 때: tan(θ) = liftHeight / rPerp
        const maxTheta = rPerp > 0.01 ? Math.atan2(CFG.liftHeight, rPerp) : Math.PI / 6;

        tipState = {
            pivotPt, axis: edgeDir, omega: 0, theta: 0,
            totalMass: totalW, torqueArm, Ieff,
            maxTheta,
            rotSign,
            origPos: deskGroup.position.clone(),
            origQuat: deskGroup.quaternion.clone()
        };
    }

    function distPointToSegment(px, pz, ax, az, bx, bz) {
        const dx = bx-ax, dz = bz-az;
        const len2 = dx*dx + dz*dz;
        if (len2 === 0) return Math.sqrt((px-ax)**2 + (pz-az)**2);
        let t = ((px-ax)*dx + (pz-az)*dz) / len2;
        t = Math.max(0, Math.min(1, t));
        const nx = ax + t*dx, nz = az + t*dz;
        return Math.sqrt((px-nx)**2 + (pz-nz)**2);
    }

    function resetTipping() {
        if (!tipState) return;
        deskGroup.position.copy(tipState.origPos);
        deskGroup.quaternion.copy(tipState.origQuat);
        tipState = null;
        // 다리 리셋
        for (const grp of legGroups) {
            grp.userData.lifted = false; grp.userData.liftPhase = 0;
            grp.position.y = 0;
            const card = document.getElementById(`lc-${grp.userData.idx}`);
            if (card) card.classList.remove('lifted');
        }
        updateSupportPoly([], false);
        activeHit = -1;
        document.getElementById('stability-status').className = 'stability-box idle';
        document.getElementById('stability-status').textContent = '빗자루를 다리로 드래그하세요';
        document.getElementById('stability-detail').textContent = '';
        updateUI();
    }

    // --- Animation ---
    const clock = new THREE.Clock();
    function animate() {
        requestAnimationFrame(animate);
        const dt = Math.min(clock.getDelta(), 0.05);
        for (const grp of legGroups) {
            if (!grp.userData.lifted) continue;
            const ud = grp.userData; ud.liftTime += dt;
            if (ud.liftPhase === 1) {
                const p = Math.min(1, ud.liftTime / CFG.liftDuration);
                grp.position.y = (1-Math.pow(1-p,3)) * CFG.liftHeight;
                if (p >= 1) { ud.liftPhase = 2; ud.liftTime = 0; }
            } else if (ud.liftPhase === 2) {
                grp.position.y = CFG.liftHeight + Math.sin(ud.liftTime*3)*0.003;
                if (ud.liftTime >= CFG.holdDuration) { ud.liftPhase = 3; ud.liftTime = 0; }
            } else if (ud.liftPhase === 3) {
                const p = Math.min(1, ud.liftTime / CFG.liftDuration);
                grp.position.y = CFG.liftHeight * (1-p*p);
                if (p >= 1) {
                    grp.position.y = 0; ud.lifted = false; ud.liftPhase = 0;
                    playActuatorSound('down');
                    const card = document.getElementById(`lc-${ud.idx}`);
                    if (card) card.classList.remove('lifted');
                    updateSupportPoly([], false);
                    document.getElementById('stability-status').className = 'stability-box idle';
                    document.getElementById('stability-status').textContent = '빗자루를 다리로 드래그하세요';
                    activeHit = -1;
                    if (currentVersion === 'v4') cwAnimTarget = {x:0, z:0};
                }
            }
        }
        const pulse = 0.5 + 0.5*Math.sin(Date.now()*0.005);
        cogMesh.material.emissiveIntensity = 0.3 + pulse*0.4;
        cogRing.rotation.z += dt*0.5;
        if (approachType !== 'vacuum') {
            broomPivot.rotation.z = Math.PI/7 + Math.sin(Date.now()*0.002)*0.02;
        }

        // Counterweight: 실시간 위치 → CFG 갱신 → CoG 따라감
        if (cwBlock && cwAnimTarget) {
            const spd = 4.0;
            const dx = cwAnimTarget.x - cwBlock.position.x;
            const dz = cwAnimTarget.z - cwBlock.position.z;
            cwBlock.position.x += dx * spd * dt;
            cwBlock.position.z += dz * spd * dt;
            if (cwRailZ) cwRailZ.position.x = cwBlock.position.x;
            CFG.cwX = cwBlock.position.x;
            CFG.cwZ = cwBlock.position.z;
            updateUI();
            const posEl = document.getElementById('cw-pos');
            if (posEl) posEl.textContent = `(${CFG.cwX.toFixed(2)}, ${CFG.cwZ.toFixed(2)})`;
            if (cwPendingLeg >= 0 && Math.abs(dx) < 0.005 && Math.abs(dz) < 0.005) {
                const pi = cwPendingLeg; cwPendingLeg = -1;
                executeLift(pi);
            }
        }

        // --- Tipping physics integration ---
        if (tipState && !tipState.done) {
            const g = 9.81;
            // τ = m*g*d*cos(θ), α = τ/I
            const alpha = (tipState.totalMass * g * tipState.torqueArm * Math.cos(tipState.theta)) / tipState.Ieff;
            tipState.omega += alpha * dt;
            tipState.theta += tipState.omega * dt;

            // 회전 적용: pivot 기준으로 axis 방향 회전
            const q = new THREE.Quaternion();
            q.setFromAxisAngle(tipState.axis, tipState.theta * tipState.rotSign);
            deskGroup.position.copy(tipState.origPos);
            deskGroup.position.sub(tipState.pivotPt);
            deskGroup.position.applyQuaternion(q);
            deskGroup.position.add(tipState.pivotPt);
            deskGroup.quaternion.copy(tipState.origQuat);
            deskGroup.quaternion.premultiply(q);

            // 최대 각도 도달 → 정지 후 3초 뒤 리셋
            if (tipState.theta >= tipState.maxTheta) {
                tipState.omega = 0;
                tipState.theta = tipState.maxTheta;
                const statusEl = document.getElementById('stability-status');
                statusEl.textContent = '💥 넘어졌습니다! 3초 후 리셋...';
                setTimeout(resetTipping, 3000);
                tipState = { ...tipState, done: true }; // 더 이상 적분 안 함
            }
            if (tipState && tipState.done) {
                // 정지 상태 유지
            }
        }

        controls.update();
        renderer.render(scene, camera);
    }

    // Resize
    function onResize() {
        const w = container.clientWidth, h = container.clientHeight;
        camera.aspect = w/h; camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    }
    window.addEventListener('resize', onResize); onResize();

    // Rebuild
    function rebuildAll() {
        if (cogMesh) scene.remove(cogMesh);
        if (cogRing) scene.remove(cogRing);
        if (cogLine) scene.remove(cogLine);
        if (polyMesh) { scene.remove(polyMesh); polyMesh = null; }
        if (polyEdge) { scene.remove(polyEdge); polyEdge = null; }
        buildDesk(); buildProximityRings(); updateUI();
    }

    // Sliders
    function bindSlider(id, key, valId, fmt) {
        const sl = document.getElementById(id), vl = document.getElementById(valId);
        sl.addEventListener('input', () => {
            CFG[key] = parseFloat(sl.value);
            vl.textContent = fmt ? fmt(CFG[key]) : CFG[key].toFixed(2);
            rebuildAll();
        });
    }
    bindSlider('slider-objMass', 'objMass', 'val-objMass', v=>v.toFixed(1));
    bindSlider('slider-deskMass', 'deskMass', 'val-deskMass', v=>v.toFixed(1));
    bindSlider('slider-deskW', 'deskW', 'val-deskW');
    bindSlider('slider-deskD', 'deskD', 'val-deskD');
    bindSlider('slider-deskH', 'deskH', 'val-deskH');

    // Counterweight slider
    const cwSlider = document.getElementById('slider-cwMass');
    const cwValEl = document.getElementById('val-cwMass');
    if (cwSlider) {
        cwSlider.addEventListener('input', () => {
            CFG.cwMass = parseFloat(cwSlider.value);
            cwValEl.textContent = CFG.cwMass.toFixed(1);
            updateUI();
        });
    }

    document.getElementById('btn-reset-obj').addEventListener('click', () => {
        CFG.objX = 0; CFG.objZ = 0;
        objMesh.position.x = 0; objMesh.position.z = 0;
        if (currentVersion === 'v4') { CFG.cwX = 0; CFG.cwZ = 0; cwAnimTarget = {x:0,z:0}; }
        updateUI();
    });

    // --- Version Tabs ---
    document.getElementById('version-tabs').addEventListener('click', (e) => {
        const tab = e.target.closest('.version-tab');
        if (!tab) return;
        const ver = tab.dataset.version;
        if (ver === currentVersion) return;
        currentVersion = ver;
        document.querySelectorAll('.version-tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        activeHit = -1;
        const cwEl = document.getElementById('cw-settings');
        if (cwEl) cwEl.style.display = (ver === 'v4' || ver === 'v5') ? 'block' : 'none';
        const v5El = document.getElementById('v5-settings');
        if (v5El) v5El.style.display = (ver === 'v5') ? 'block' : 'none';
        CFG.cwX = 0; CFG.cwZ = 0; cwAnimTarget = null;
        // V5: 접근물체로 변경, 다른 버전: 빗자루
        if (ver === 'v5') {
            buildApproachObject('vacuum');
        } else {
            buildApproachObject('broom');
        }
        rebuildAll();
        document.getElementById('stability-status').className = 'stability-box idle';
        document.getElementById('stability-status').textContent = ver === 'v5' ? '로봇청소기를 다리 근처로 드래그하세요' : '빗자루를 다리로 드래그하세요';
    });

    // --- Safety Toggle ---
    document.getElementById('btn-safety-toggle').addEventListener('click', function() {
        safetyEnabled = !safetyEnabled;
        if (tipState) resetTipping();
        this.className = safetyEnabled ? 'safety-toggle on' : 'safety-toggle off';
        this.textContent = safetyEnabled ? '🔒 ON' : '🔓 OFF';
        const statusEl = document.getElementById('stability-status');
        if (!safetyEnabled) {
            statusEl.className = 'stability-box unstable';
            statusEl.textContent = '⚠️ 안전장치 OFF — 불안정 시 넘어집니다!';
        } else {
            statusEl.className = 'stability-box idle';
            statusEl.textContent = '빗자루를 다리로 드래그하세요';
        }
    });

    updateUI(); animate();
})();
