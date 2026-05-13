// OrbitControls inline (from Three.js examples)
THREE.OrbitControls = (function () {
    function OrbitControls(camera, domElement) {
        this.camera = camera;
        this.domElement = domElement;
        this.target = new THREE.Vector3();
        this.enableDamping = false;
        this.dampingFactor = 0.05;
        this.minDistance = 0;
        this.maxDistance = Infinity;
        this.rotateSpeed = 1.0;
        this.zoomSpeed = 1.0;
        this.panSpeed = 1.0;
        this.enabled = true;

        var scope = this;
        var spherical = new THREE.Spherical();
        var sphericalDelta = new THREE.Spherical();
        var panOffset = new THREE.Vector3();
        var scale = 1;
        var rotateStart = new THREE.Vector2();
        var panStart = new THREE.Vector2();
        var state = -1;

        function getZoomScale() { return Math.pow(0.95, scope.zoomSpeed); }
        function rotateLeft(a) { sphericalDelta.theta -= a; }
        function rotateUp(a) { sphericalDelta.phi -= a; }
        function panLeft(d, m) { var v = new THREE.Vector3(); v.setFromMatrixColumn(m, 0); v.multiplyScalar(-d); panOffset.add(v); }
        function panUp(d, m) { var v = new THREE.Vector3(); v.setFromMatrixColumn(m, 1); v.multiplyScalar(d); panOffset.add(v); }
        function pan(dx, dy) {
            var el = scope.domElement, pos = scope.camera.position;
            var off = pos.clone().sub(scope.target);
            var td = off.length() * Math.tan((scope.camera.fov / 2) * Math.PI / 180);
            panLeft(2 * dx * td / el.clientHeight, scope.camera.matrix);
            panUp(2 * dy * td / el.clientHeight, scope.camera.matrix);
        }

        this.update = function () {
            var offset = new THREE.Vector3();
            var quat = new THREE.Quaternion().setFromUnitVectors(camera.up, new THREE.Vector3(0, 1, 0));
            var quatInv = quat.clone().invert();
            var position = scope.camera.position;
            offset.copy(position).sub(scope.target);
            offset.applyQuaternion(quat);
            spherical.setFromVector3(offset);
            spherical.theta += sphericalDelta.theta;
            spherical.phi += sphericalDelta.phi;
            spherical.phi = Math.max(0.05, Math.min(Math.PI - 0.05, spherical.phi));
            spherical.radius *= scale;
            spherical.radius = Math.max(scope.minDistance, Math.min(scope.maxDistance, spherical.radius));
            scope.target.add(panOffset);
            offset.setFromSpherical(spherical);
            offset.applyQuaternion(quatInv);
            position.copy(scope.target).add(offset);
            scope.camera.lookAt(scope.target);
            sphericalDelta.set(0, 0, 0);
            panOffset.set(0, 0, 0);
            scale = 1;
        };

        function onMouseDown(e) {
            if (!scope.enabled) return;
            e.preventDefault();
            if (e.button === 0) { state = 0; rotateStart.set(e.clientX, e.clientY); }
            else if (e.button === 2) { state = 2; panStart.set(e.clientX, e.clientY); }
            document.addEventListener('mousemove', onMouseMove, false);
            document.addEventListener('mouseup', onMouseUp, false);
        }
        function onMouseMove(e) {
            if (!scope.enabled) return;
            e.preventDefault();
            if (state === 0) {
                rotateLeft(2 * Math.PI * (e.clientX - rotateStart.x) / domElement.clientHeight * scope.rotateSpeed);
                rotateUp(2 * Math.PI * (e.clientY - rotateStart.y) / domElement.clientHeight * scope.rotateSpeed);
                rotateStart.set(e.clientX, e.clientY);
            } else if (state === 2) {
                pan(e.clientX - panStart.x, e.clientY - panStart.y);
                panStart.set(e.clientX, e.clientY);
            }
            scope.update();
        }
        function onMouseUp() { state = -1; document.removeEventListener('mousemove', onMouseMove); document.removeEventListener('mouseup', onMouseUp); }
        function onWheel(e) { if (!scope.enabled) return; e.preventDefault(); scale *= e.deltaY < 0 ? 1/getZoomScale() : getZoomScale(); scope.update(); }
        function onCtx(e) { e.preventDefault(); }

        domElement.addEventListener('mousedown', onMouseDown, false);
        domElement.addEventListener('wheel', onWheel, { passive: false });
        domElement.addEventListener('contextmenu', onCtx, false);
        this.update();
    }
    return OrbitControls;
})();
