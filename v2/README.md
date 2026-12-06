# Байконур 3D · v2 (лёгкая версия)

Отдельная экспериментальная версия макета. Действующий музей (`/museum.html`, `/workshop.html`) не затронут: всё лежит в этой папке.

## Как устроено
- Сцена «запекается» из действующего музея: `tools/export.mjs` открывает museum.html в headless Chromium, ждёт все ленивые модели, подлетает камерой к каждой площадке (чтобы включилась ближняя детализация) и выгружает видимое в сырые GLB.
- `tools/optimize.mjs`: подробная модель площадки (dedup, instancing, join, weld, мягкое упрощение, квантование, meshopt, WebP-текстуры) и дальний LOD (одна окрашенная по вершинам сетка на площадку, всё вместе в `data/overview.glb`).
- `tools/bake_satellite.py`: спутниковая подложка с UV-коррекцией и расширением запекается в обычные текстуры, привязанные к координатам мира.
- `tools/build.mjs`: собирает `app.js` (esbuild) и данные `data/scene.json`, `cards.json`, `encyclopedia.json`, `credits.html`.
- `src/app.js`: просмотрщик. Рендер по требованию, LOD по расстоянию с LRU-выгрузкой, адаптивное разрешение, DOM-подписи без пересечений.
- `tools/qa.mjs`: замер загрузки, draw calls и сценариев (поиск, карточка, машина времени, режимы, крупный план).
- `tools/make-artifact.sh`: упаковка для приватной ссылки claude.ai (хост не отдаёт `.glb`, поэтому модели переименованы в `.glb.wasm`).

## Пересборка
```
python3 -m http.server 8080            # из корня репозитория
SHARD=0/2 node v2/tools/export.mjs & SHARD=1/2 node v2/tools/export.mjs   # пишет /tmp/bake/raw
node v2/tools/optimize.mjs /tmp/bake/raw v2/data
python3 -I v2/tools/bake_satellite.py . v2/data
node v2/tools/build.mjs /tmp/bake/raw
node v2/tools/qa.mjs http://localhost:8080/v2/ [mobile]
```
Зависимости инструментов: @gltf-transform/*, meshoptimizer, sharp, esbuild, three@0.160, playwright.
