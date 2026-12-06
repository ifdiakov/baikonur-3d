# Быстрая сборка полного музея (fast)

Тот же музей, что на museum.rockettrip.space (все модели, анимации, сценарии,
прелоадер, вечерняя сцена), собранный для быстрой загрузки. Действующий сайт и
файлы в корне репозитория не меняются: изменения лежат в `fast/overlay/`,
сборка складывается во временную папку.

```
bash fast/tools/assemble.sh /tmp/fast-src          # корень репозитория + overlay
node fast/tools/build.mjs /tmp/fast-src /tmp/fast-dist   # статический сайт
node fast/tools/make-artifact.mjs /tmp/fast-dist /tmp/fast-art  # только для claude.ai
```
Нужны пакеты из `package.json` репозитория (esbuild, @gltf-transform, meshoptimizer).

## Что сделано
| Область | Было (main) | Стало |
|---|---|---|
| Запросов при старте | 335 | ~105 (ПК), ~126 (телефон) |
| JS | ~280 модулей + 230 КБ inline | 1 бандл + общие чанки, минификация |
| Размер сайта | 121 МБ | 60 МБ (удалены неиспользуемые assets/public-v1 и отчёты) |
| Площадка 118 | 1,49 МБ PNG-текстура | 0,80 МБ (WebP) |
| Двойные загрузки | catalog.json ×2, модели 31/118 с `consumer=` | по одному разу |
| Нарезка дорог при старте | ~8 с в основном потоке | в Web Worker параллельно |
| Общий вид: вызовы отрисовки | ~2050 | ~1000 |
| Общий вид: треугольники | 4,1 млн | 2,75 млн |

* `src/detail-culling.js` — LOD по экранному размеру: детали меньше ~2 px
  убираются из слоя рендера (`layers`), `.visible` не трогается.
* `src/road-lighting.js` — дальний (несколько треугольников) двойник фонарей
  при высокой камере.
* `src/road-fragment-removals.js` + `src/osm-transport.js` — 78 обрывков АД
  (изолированные куски и тупики < 5 ед.) не строятся; кэши дорог и воркер
  пересобраны (`scripts/build-grounded-transport-cache.mjs`). Список получен
  `fast/tools/find-road-fragments.py` (4 итерации до сходимости).
* `src/road-editor.js` — первая физическая нарезка дорог по правкам владельца
  выполняется в воркере; дороги без нарезки не показываются.
* `data/next-launch.json`, `museum.html` — просроченный «Прогресс МС-36»
  заменён на «Союз МС-30», март 2027 (дата уточняется); выбор следующего
  пуска теперь по дате.
* `assets/terrain/satellite-detail-v2-4k.jpg` (ПК) и `-2k.jpg` (телефоны) — подложка,
  пересобранная из исходного снимка 4000×3855 (было 1278 px): цвет из согласованной v1,
  мелкие детали из исходника, швы мозаики подавлены; привязка прежняя
  (`fast/tools/build-satellite-detail.py`).
* `src/museum-mobile.css` — меню на телефоне больше не висит поверх верхней
  панели (его сбрасывал museum-chrome.css).

## Не сделано / ограничения
* ЖД-сеть: явных обрывков нет; выравнивание путей вдоль дороги (issue #13, п.2–3) не трогалось.
* Крупные модели (Сатурн ИП-5, «Протоны», «Буран») на общем виде рисуются целиком.
* Замеры — Chromium с программным WebGL в облаке; на реальных устройствах нужна проверка.

## Fix: roads sinking under terrain (2026-12-06)
- detail-culling.js no longer culls road/rail/marking/terrain meshes or polygon-offset/transparent/no-depth-write materials, and recomputes stale bounding spheres when position attributes change.
- road-fragment-removals.js keeps 15 access roads ending within 25 units of a site (78 → 63 removed fragments); transport bakes rebuilt.
- road-editor.js: initial worker cut hides source meshes until the cut lands and retries if geometry changed meanwhile; `?syncCut` debug flag in museum.html.
