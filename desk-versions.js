// desk-versions.js — 버전별 다리 배치 및 기하학 유틸리티
window.DeskVersions = (function() {
    function getLegs(version, W, D) {
        const hw = W/2 - 0.04, hd = D/2 - 0.04;
        const corners = [
            {x:-hw, z:-hd, label:'A', type:'corner'},
            {x: hw, z:-hd, label:'B', type:'corner'},
            {x: hw, z: hd, label:'C', type:'corner'},
            {x:-hw, z: hd, label:'D', type:'corner'}
        ];
        if (version === 'v1') return corners;
        if (version === 'v2') {
            return [...corners, {x:0, z:0, label:'E', type:'extra'}];
        }
        if (version === 'v3') {
            const f = hw * 0.55;
            return [...corners,
                {x:-f, z:0, label:'E', type:'extra'},
                {x: f, z:0, label:'F', type:'extra'}
            ];
        }
        if (version === 'v4') return corners;
        if (version === 'v5') return corners; // 4다리 + 무게추 + 근접감지
        return corners;
    }

    // Convex hull (Graham scan) for 2D points {x,z}
    function convexHull(pts) {
        if (pts.length < 3) return pts.slice();
        const sorted = pts.slice().sort((a,b) => a.x-b.x || a.z-b.z);
        const cross = (O,A,B) => (A.x-O.x)*(B.z-O.z)-(A.z-O.z)*(B.x-O.x);
        const lower = [];
        for (const p of sorted) {
            while (lower.length >= 2 && cross(lower[lower.length-2], lower[lower.length-1], p) <= 0) lower.pop();
            lower.push(p);
        }
        const upper = [];
        for (let i = sorted.length-1; i >= 0; i--) {
            const p = sorted[i];
            while (upper.length >= 2 && cross(upper[upper.length-2], upper[upper.length-1], p) <= 0) upper.pop();
            upper.push(p);
        }
        upper.pop(); lower.pop();
        return lower.concat(upper);
    }

    // Point in convex polygon (cross product sign test)
    function pointInPolygon(px, pz, hull) {
        if (hull.length < 3) return false;
        let pos = 0, neg = 0;
        for (let i = 0; i < hull.length; i++) {
            const a = hull[i], b = hull[(i+1) % hull.length];
            const d = (b.x-a.x)*(pz-a.z) - (b.z-a.z)*(px-a.x);
            if (d > 0) pos++; else if (d < 0) neg++;
            if (pos > 0 && neg > 0) return false;
        }
        return true;
    }

    // N-leg load distribution using inverse-distance-squared weighting
    function calcLoads(legs, cogX, cogZ, totalW) {
        if (legs.length === 0) return [];
        // Special case: 4 corner legs = bilinear
        if (legs.length === 4 && legs.every(l => l.type === 'corner')) {
            const hw = Math.abs(legs[0].x), hd = Math.abs(legs[0].z);
            const nx = (cogX + hw)/(2*hw), nz = (cogZ + hd)/(2*hd);
            return [
                (1-nx)*(1-nz)*totalW, nx*(1-nz)*totalW,
                nx*nz*totalW, (1-nx)*nz*totalW
            ];
        }
        // General: inverse distance squared
        const weights = legs.map(l => {
            const dx = l.x - cogX, dz = l.z - cogZ;
            const d2 = dx*dx + dz*dz + 0.001;
            return 1/d2;
        });
        const sum = weights.reduce((a,b) => a+b, 0);
        return weights.map(w => (w/sum) * totalW);
    }

    return { getLegs, convexHull, pointInPolygon, calcLoads };
})();
