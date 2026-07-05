/**
 * UNBUILT — Virtual Walkthrough
 * 360° equirectangular panorama viewer.
 * Vanilla JS + Three.js. No build step required.
 */
(function () {
  "use strict";

  var SCENES = []; // populated by discoverScenes() at startup
  var IMAGES_DIR = "images/";

  // ---------------------------------------------------------
  // Dynamic image discovery
  // ---------------------------------------------------------
  // Strategy:
  //  1. Ask the server for a live directory listing of /images.
  //     This works out of the box with `python3 -m http.server`,
  //     Apache/Nginx with autoindex on, and similar setups — so
  //     dropping a new JPG in the folder and refreshing is enough.
  //  2. If the server doesn't expose a listing (Netlify, Vercel,
  //     GitHub Pages, S3, etc.), fall back to /images/manifest.json,
  //     a plain file list kept up to date by
  //     `python3 scripts/generate-manifest.py`.
  var IMG_EXT_RE = /\.(jpe?g|png)$/i;

  function discoverFromDirectoryListing() {
    return fetch(IMAGES_DIR, { cache: "no-store" }).then(function (res) {
      if (!res.ok) throw new Error("no directory listing");
      var ct = res.headers.get("content-type") || "";
      if (ct.indexOf("html") === -1) throw new Error("not a listing");
      return res.text();
    }).then(function (html) {
      var doc = new DOMParser().parseFromString(html, "text/html");
      var hrefs = Array.prototype.slice.call(doc.querySelectorAll("a"))
        .map(function (a) { return a.getAttribute("href") || ""; });

      var files = hrefs
        .map(function (href) { return decodeURIComponent(href.split("/").pop() || ""); })
        .filter(function (name) { return IMG_EXT_RE.test(name); });

      files = files.filter(function (name, i) { return files.indexOf(name) === i; }); // dedupe
      if (!files.length) throw new Error("empty listing");
      return files;
    });
  }

  function discoverFromManifest() {
    return fetch(IMAGES_DIR + "manifest.json", { cache: "no-store" }).then(function (res) {
      if (!res.ok) throw new Error("no manifest.json");
      return res.json();
    }).then(function (list) {
      if (!Array.isArray(list) || !list.length) throw new Error("empty manifest");
      return list.filter(function (name) { return IMG_EXT_RE.test(name); });
    });
  }

  function discoverScenes() {
    return discoverFromDirectoryListing().catch(discoverFromManifest);
  }

  // ---------------------------------------------------------
  // Filename -> { floor, label } parsing
  //   "Upper Floor-Master Bedroom.jpg"  ->  floor: "Upper Floor", label: "Master Bedroom"
  //   "Backyard.jpg"                    ->  floor: "Rooms",       label: "Backyard"
  //   "2_Upper Floor-Bathroom.jpg"      ->  floor: "Upper Floor" sorted 2nd, label: "Bathroom"
  // ---------------------------------------------------------
  function titleCase(str) {
    return str.replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  }

  function slugify(str) {
    return str.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || "scene";
  }

  function parseFilename(filename) {
    var base = filename.replace(IMG_EXT_RE, "");
    base = decodeURIComponent(base);

    var dashIndex = base.indexOf("-");
    var floorRaw, label;
    if (dashIndex > -1) {
      floorRaw = base.substring(0, dashIndex).trim();
      label = base.substring(dashIndex + 1).trim();
    } else {
      floorRaw = "Rooms";
      label = base.trim();
    }

    // optional leading sort-order prefix on the floor segment: "2_Upper Floor" or "2 Upper Floor"
    var floorSort = Infinity;
    var orderMatch = floorRaw.match(/^(\d+)[\s_]+(.*)$/);
    if (orderMatch) {
      floorSort = parseInt(orderMatch[1], 10);
      floorRaw = orderMatch[2].trim();
    }

    var floor = titleCase(floorRaw) || "Rooms";
    label = titleCase(label) || filename.replace(IMG_EXT_RE, "");

    return {
      id: slugify(floor) + "--" + slugify(label),
      label: label,
      floor: floor,
      floorSort: floorSort,
      file: IMAGES_DIR + filename,
      heading: 0
    };
  }

  function buildScenesFromFilenames(filenames) {
    var scenes = filenames.map(parseFilename);
    scenes.sort(function (a, b) {
      if (a.floorSort !== b.floorSort) return a.floorSort - b.floorSort;
      if (a.floor !== b.floor) return a.floor.localeCompare(b.floor);
      return a.label.localeCompare(b.label);
    });
    return scenes;
  }

  // ---------------------------------------------------------
  // DOM refs
  // ---------------------------------------------------------
  var canvas       = document.getElementById("pano-canvas");
  var loader       = document.getElementById("loader");
  var loaderPct    = document.getElementById("loader-pct");
  var loaderRing   = document.getElementById("loader-ring");
  var sceneTagName = document.getElementById("scene-tag-name");
  var sceneTagFloor= document.getElementById("scene-tag-floor");
  var switcher     = document.getElementById("switcher");
  var dragHint     = document.getElementById("drag-hint");
  var compassNeedle= document.getElementById("compass-needle");
  var stage        = document.querySelector(".stage");
  var btnGrid      = document.getElementById("btn-grid");
  var btnFullscreen= document.getElementById("btn-fullscreen");
  var zoomIn       = document.getElementById("zoom-in");
  var zoomOut      = document.getElementById("zoom-out");
  var zoomFill     = document.getElementById("zoom-fill");

  // ---------------------------------------------------------
  // Three.js setup
  // ---------------------------------------------------------
  var FOV_MIN = 30, FOV_MAX = 100, FOV_DEFAULT = 75;

  var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

  var scene = new THREE.Scene();
  var camera = new THREE.PerspectiveCamera(FOV_DEFAULT, 1, 0.1, 1000);
  camera.target = new THREE.Vector3(0, 0, 0);

  var sphereGeo = new THREE.SphereGeometry(500, 60, 40);
  sphereGeo.scale(-1, 1, 1); // view from inside

  var currentMesh = null;
  var nextMesh = null;

  var textureLoader = new THREE.TextureLoader();
  textureLoader.crossOrigin = "anonymous";

  // orientation state
  var lon = 0, lat = 0;
  var targetLon = 0, targetLat = 0;
  var autoRotate = false;
  var autoRotateTimer = null;
  var isUserInteracting = false;

  function resize() {
    var w = stage.clientWidth, h = stage.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener("resize", resize);

  // ---------------------------------------------------------
  // Pointer / touch controls (mouse + finger, unified via Pointer Events)
  // ---------------------------------------------------------
  var pointers = {};        // active pointer positions, keyed by pointerId
  var dragState = null;     // { startX, startY, startLon, startLat }
  var pinchStartDist = null;
  var pinchStartFov = null;

  function distance(p1, p2) {
    var dx = p1.x - p2.x, dy = p1.y - p2.y;
    return Math.sqrt(dx * dx + dy * dy);
  }

  canvas.addEventListener("pointerdown", function (e) {
    canvas.setPointerCapture(e.pointerId);
    pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
    var ids = Object.keys(pointers);

    if (ids.length === 1) {
      isUserInteracting = true;
      canvas.classList.add("grabbing");
      dragState = { startX: e.clientX, startY: e.clientY, startLon: targetLon, startLat: targetLat };
      hideHint();
      clearTimeout(autoRotateTimer);
      autoRotate = false;
    } else if (ids.length === 2) {
      var pts = ids.map(function (id) { return pointers[id]; });
      pinchStartDist = distance(pts[0], pts[1]);
      pinchStartFov = camera.fov;
      dragState = null;
    }
  });

  canvas.addEventListener("pointermove", function (e) {
    if (!pointers[e.pointerId]) return;
    pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
    var ids = Object.keys(pointers);

    if (ids.length === 1 && dragState) {
      var dx = e.clientX - dragState.startX;
      var dy = e.clientY - dragState.startY;
      var sensitivity = 0.13 * (camera.fov / FOV_DEFAULT);
      targetLon = dragState.startLon - dx * sensitivity;
      targetLat = dragState.startLat + dy * sensitivity;
      targetLat = Math.max(-85, Math.min(85, targetLat));
    } else if (ids.length === 2 && pinchStartDist) {
      var pts = ids.map(function (id) { return pointers[id]; });
      var d = distance(pts[0], pts[1]);
      var scale = pinchStartDist / d;
      setFov(pinchStartFov * scale);
    }
  });

  function endPointer(e) {
    delete pointers[e.pointerId];
    var ids = Object.keys(pointers);
    if (ids.length === 0) {
      isUserInteracting = false;
      canvas.classList.remove("grabbing");
      dragState = null;
      scheduleAutoRotate();
    } else if (ids.length === 1) {
      var id = ids[0];
      dragState = { startX: pointers[id].x, startY: pointers[id].y, startLon: targetLon, startLat: targetLat };
      pinchStartDist = null;
    }
  }
  canvas.addEventListener("pointerup", endPointer);
  canvas.addEventListener("pointercancel", endPointer);
  canvas.addEventListener("pointerleave", function (e) {
    if (pointers[e.pointerId]) endPointer(e);
  });

  // mouse wheel zoom (desktop)
  canvas.addEventListener("wheel", function (e) {
    e.preventDefault();
    setFov(camera.fov + e.deltaY * 0.025);
  }, { passive: false });

  function setFov(v) {
    camera.fov = Math.max(FOV_MIN, Math.min(FOV_MAX, v));
    camera.updateProjectionMatrix();
    updateZoomUI();
  }
  function updateZoomUI() {
    // invert: lower fov = zoomed in = fuller bar
    var pct = 1 - (camera.fov - FOV_MIN) / (FOV_MAX - FOV_MIN);
    zoomFill.style.height = (pct * 100) + "%";
  }
  zoomIn.addEventListener("click", function () { setFov(camera.fov - 12); });
  zoomOut.addEventListener("click", function () { setFov(camera.fov + 12); });

  function hideHint() {
    if (dragHint && !dragHint.classList.contains("hidden")) {
      dragHint.classList.add("hidden");
    }
  }

  function scheduleAutoRotate() {
    clearTimeout(autoRotateTimer);
    autoRotateTimer = setTimeout(function () { autoRotate = true; }, 3500);
  }

  // ---------------------------------------------------------
  // Render loop
  // ---------------------------------------------------------
  function animate() {
    requestAnimationFrame(animate);

    if (autoRotate && !isUserInteracting) {
      targetLon += 0.025;
    }

    // ease camera toward target for smooth, weighty drag feel
    lon += (targetLon - lon) * 0.12;
    lat += (targetLat - lat) * 0.12;

    var phi = THREE.MathUtils.degToRad(90 - lat);
    var theta = THREE.MathUtils.degToRad(lon);

    camera.target.x = 500 * Math.sin(phi) * Math.cos(theta);
    camera.target.y = 500 * Math.cos(phi);
    camera.target.z = 500 * Math.sin(phi) * Math.sin(theta);
    camera.lookAt(camera.target);

    // compass needle follows yaw
    compassNeedle.style.transform = "rotate(" + (-lon) + "deg)";

    renderer.render(scene, camera);
  }

  // ---------------------------------------------------------
  // Scene (image) loading
  // ---------------------------------------------------------
  var activeSceneId = null;

  function loadScene(sceneDef, opts) {
    opts = opts || {};
    showLoader(true);

    textureLoader.load(
      encodeURI(sceneDef.file),
      function onLoad(texture) {
        texture.minFilter = THREE.LinearFilter;
        texture.wrapS = THREE.RepeatWrapping; // seamless horizontal wrap

        var material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity: 0 });
        var mesh = new THREE.Mesh(sphereGeo, material);
        scene.add(mesh);

        crossFade(mesh, function () {
          showLoader(false);
        });

        if (typeof sceneDef.heading === "number") {
          targetLon = sceneDef.heading;
          lon = sceneDef.heading;
        }

        activeSceneId = sceneDef.id;
        updateSceneTag(sceneDef);
        updateActiveThumb(sceneDef.id);
        setLoaderPct(100);
      },
      function onProgress(xhr) {
        if (xhr.lengthComputable) {
          var pct = Math.round((xhr.loaded / xhr.total) * 100);
          setLoaderPct(pct);
        }
      },
      function onError() {
        setLoaderPct(0);
        loaderPct.textContent = "Image not found";
        console.error("Could not load panorama: " + sceneDef.file);
      }
    );
  }

  function crossFade(mesh, done) {
    var duration = 500;
    var start = performance.now();
    var prevMesh = currentMesh;

    function step(now) {
      var t = Math.min(1, (now - start) / duration);
      mesh.material.opacity = t;
      if (prevMesh) prevMesh.material.opacity = 1 - t;
      if (t < 1) {
        requestAnimationFrame(step);
      } else {
        if (prevMesh) {
          scene.remove(prevMesh);
          prevMesh.material.map.dispose();
          prevMesh.material.dispose();
        }
        currentMesh = mesh;
        if (done) done();
      }
    }
    requestAnimationFrame(step);
  }

  function showLoader(visible) {
    if (visible) {
      loader.classList.remove("hidden");
      setLoaderPct(0);
    } else {
      loader.classList.add("hidden");
    }
  }
  function setLoaderPct(pct) {
    loaderPct.textContent = pct + "%";
    var circumference = 106;
    loaderRing.style.strokeDashoffset = circumference - (circumference * pct / 100);
  }

  function updateSceneTag(sceneDef) {
    sceneTagName.textContent = sceneDef.label;
    sceneTagFloor.textContent = (sceneDef.floor || "").toUpperCase();
  }

  // ---------------------------------------------------------
  // Room switcher UI (grouped by floor)
  // ---------------------------------------------------------
  function buildSwitcher() {
    var floors = [];
    var byFloor = {};
    SCENES.forEach(function (s) {
      var f = s.floor || "Rooms";
      if (!byFloor[f]) { byFloor[f] = []; floors.push(f); }
      byFloor[f].push(s);
    });

    switcher.innerHTML = "";
    floors.forEach(function (floorName) {
      var group = document.createElement("div");
      group.className = "switcher__group";

      var label = document.createElement("div");
      label.className = "switcher__floor";
      label.textContent = floorName.toUpperCase();
      group.appendChild(label);

      var rooms = document.createElement("div");
      rooms.className = "switcher__rooms";

      byFloor[floorName].forEach(function (s) {
        var thumb = document.createElement("div");
        thumb.className = "room-thumb";
        thumb.style.backgroundImage = "url('" + encodeURI(s.file) + "')";
        thumb.dataset.id = s.id;
        thumb.setAttribute("role", "button");
        thumb.setAttribute("tabindex", "0");
        thumb.setAttribute("aria-label", "View " + s.label);

        var lbl = document.createElement("div");
        lbl.className = "room-thumb__label";
        lbl.textContent = s.label;
        thumb.appendChild(lbl);

        thumb.addEventListener("click", function () {
          if (s.id !== activeSceneId) loadScene(s);
        });
        thumb.addEventListener("keydown", function (e) {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            if (s.id !== activeSceneId) loadScene(s);
          }
        });

        rooms.appendChild(thumb);
      });

      group.appendChild(rooms);
      switcher.appendChild(group);
    });
  }

  function updateActiveThumb(id) {
    var thumbs = switcher.querySelectorAll(".room-thumb");
    thumbs.forEach(function (t) {
      t.classList.toggle("active", t.dataset.id === id);
    });
  }

  // ---------------------------------------------------------
  // Top bar controls
  // ---------------------------------------------------------
  btnGrid.addEventListener("click", function () {
    var on = stage.classList.toggle("grid-on");
    btnGrid.setAttribute("aria-pressed", on ? "true" : "false");
  });

  btnFullscreen.addEventListener("click", function () {
    var el = document.documentElement;
    if (!document.fullscreenElement) {
      (el.requestFullscreen || el.webkitRequestFullscreen || function () {}).call(el);
    } else {
      (document.exitFullscreen || document.webkitExitFullscreen || function () {}).call(document);
    }
  });

  // ---------------------------------------------------------
  // Init
  // ---------------------------------------------------------
  var emptyState = document.getElementById("empty-state");

  function init() {
    resize();
    updateZoomUI();
    showLoader(true);

    discoverScenes().then(function (filenames) {
      SCENES = buildScenesFromFilenames(filenames);
      if (!SCENES.length) throw new Error("no scenes");

      buildSwitcher();
      loadScene(SCENES[0]);
      scheduleAutoRotate();

      setTimeout(function () {
        if (!isUserInteracting) hideHint();
      }, 6000);
    }).catch(function () {
      showLoader(false);
      emptyState.classList.remove("hidden");
    });

    animate();
  }

  init();
})();
