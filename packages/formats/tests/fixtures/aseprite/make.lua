-- Reference drawings for the .aseprite reader. From this folder:
--   aseprite -b --script-param dir=. --script make.lua
-- Each `<name>.aseprite` is drawn by Aseprite itself to `<name>.png`: its frames in a row.
local dir = app.params.dir
local pc = app.pixelColor

local function save(sprite, name)
  local file = dir .. "/" .. name .. ".aseprite"
  sprite:saveAs(file)
  local strip = Image(sprite.width * #sprite.frames, sprite.height, ColorMode.RGB)
  for f = 1, #sprite.frames do
    local frame = Image(sprite.width, sprite.height, ColorMode.RGB)
    frame:drawSprite(sprite, f)
    for y = 0, frame.height - 1 do for x = 0, frame.width - 1 do
      strip:drawPixel((f - 1) * frame.width + x, y, frame:getPixel(x, y))
    end end
  end
  strip:saveAs(dir .. "/" .. name .. ".png")
  sprite:close()
end

local function image(sprite, w, h, at)
  local img = Image(w, h, sprite.colorMode)
  for y = 0, h - 1 do for x = 0, w - 1 do img:drawPixel(x, y, at(x, y)) end end
  return img
end

-- Every colour and alpha a blend may meet: a varied backdrop under a varied layer.
local function under(x, y)
  return pc.rgba((x * 8) % 256, (y * 8) % 256, (x * y) % 256, ({ 255, 255, 128, 0 })[1 + (x // 4 + y // 4) % 4])
end
local function over(x, y)
  return pc.rgba((y * 37) % 256, (x * 53) % 256, (x * 11 + y * 7) % 256, ({ 255, 200, 64, 0 })[1 + (x // 2 + y // 8) % 4])
end

do
  local s = Sprite(32, 32)
  local modes = { BlendMode.NORMAL, BlendMode.MULTIPLY, BlendMode.SCREEN, BlendMode.OVERLAY, BlendMode.DARKEN,
    BlendMode.LIGHTEN, BlendMode.COLOR_DODGE, BlendMode.COLOR_BURN, BlendMode.HARD_LIGHT, BlendMode.SOFT_LIGHT,
    BlendMode.DIFFERENCE, BlendMode.EXCLUSION, BlendMode.HSL_HUE, BlendMode.HSL_SATURATION, BlendMode.HSL_COLOR,
    BlendMode.HSL_LUMINOSITY, BlendMode.ADDITION, BlendMode.SUBTRACT, BlendMode.DIVIDE }
  for i = 2, #modes do s:newEmptyFrame(i) end
  local base = s.layers[1]
  for i, mode in ipairs(modes) do
    s:newCel(base, i, image(s, 32, 32, under), Point(0, 0))
    local layer = s:newLayer()
    layer.blendMode = mode
    layer.opacity = i % 2 == 0 and 255 or 180
    local cel = s:newCel(layer, i, image(s, 32, 32, over), Point(0, 0))
    cel.opacity = i % 3 == 0 and 140 or 255
  end
  save(s, "blends")
end

do
  -- Groups, hidden layers and groups, cels outside the canvas, z-index, linked cels, tags
  local s = Sprite(16, 16)
  for i = 2, 6 do s:newEmptyFrame(i) end
  local function solid(w, h, r, g, b, a) return image(s, w, h, function() return pc.rgba(r, g, b, a) end) end
  local a, b, c = s.layers[1], s:newLayer(), s:newLayer()
  a.name, b.name, c.name = "a", "b", "c"
  local group, inner, secret = s:newGroup(), s:newGroup(), s:newGroup()
  inner.parent = group
  b.parent = inner
  c.parent = secret
  secret.isVisible = false
  local hidden = s:newLayer()
  hidden.isVisible = false
  for f = 1, 6 do
    s:newCel(a, f, solid(8, 8, 255, 0, 0, 255), Point(f - 4, 2))
    s:newCel(b, f, solid(8, 8, 0, 200, 0, 120), Point(4, f * 2))
    s:newCel(c, f, solid(16, 16, 0, 0, 255, 255), Point(0, 0))
    s:newCel(hidden, f, solid(16, 16, 9, 9, 9, 255), Point(0, 0))
  end
  a:cel(2).zIndex = 5
  a:cel(3).zIndex = 1
  b:cel(4).zIndex = -3
  a.isContinuous = true
  app.activeSprite = s
  app.activeLayer = a
  app.range.layers = { a }
  app.range.frames = { 5, 6 }
  app.command.LinkCels()
  for i, d in ipairs({ 50, 60, 70, 80, 90, 100 }) do s.frames[i].duration = d / 1000 end
  local walk = s:newTag(1, 3) walk.name = "player.move.left"
  local turn = s:newTag(3, 4) turn.name = "turn"
  local one = s:newTag(6, 6) one.name = "fruit.Cherry"
  save(s, "layers")
end

do
  -- Indexed, with a transparent index of its own and see-through palette entries
  local s = Sprite(16, 16, ColorMode.INDEXED)
  local p = Palette(8)
  for i = 0, 7 do p:setColor(i, Color { r = i * 36, g = 255 - i * 30, b = (i * 90) % 256, a = i == 5 and 100 or 255 }) end
  s:setPalette(p)
  s.transparentColor = 3
  s:newCel(s.layers[1], 1, image(s, 16, 16, function(x, y) return (x + y) % 8 end), Point(0, 0))
  local top = s:newLayer()
  top.opacity = 128
  s:newCel(top, 1, image(s, 8, 8, function(x, y) return (x * y) % 8 end), Point(5, 5))
  save(s, "indexed")
end

do
  -- Indexed with a background layer: there the transparent index is a colour
  local s = Sprite(8, 8, ColorMode.INDEXED)
  local p = Palette(4)
  p:setColor(0, Color { r = 10, g = 20, b = 30 }) p:setColor(1, Color { r = 200, g = 0, b = 0 })
  p:setColor(2, Color { r = 0, g = 200, b = 0 }) p:setColor(3, Color { r = 0, g = 0, b = 200 })
  s:setPalette(p)
  s:newCel(s.layers[1], 1, image(s, 8, 8, function(x, y) return (x + y) % 4 end), Point(0, 0))
  app.activeSprite = s
  app.activeLayer = s.layers[1]
  app.command.BackgroundFromLayer()
  local top = s:newLayer()
  s:newCel(top, 1, image(s, 4, 4, function(x, y) return (x * y) % 4 end), Point(2, 2))
  save(s, "background")
end

do
  local s = Sprite(16, 16, ColorMode.GRAY)
  s:newCel(s.layers[1], 1, image(s, 16, 16, function(x, y) return pc.graya(x * 16, y < 8 and 255 or 130) end), Point(0, 0))
  local top = s:newLayer()
  top.opacity = 170
  top.blendMode = BlendMode.MULTIPLY
  s:newCel(top, 1, image(s, 12, 12, function(x, y) return pc.graya(y * 20, 255 - x * 15) end), Point(3, 3))
  save(s, "gray")
end

-- Hidden layers between z-indexed ones. `groups.aseprite` is `order` with its group drawn on its own
-- first: Aseprite 1.3.18 draws such a file (experimental preference compose_groups) but never writes the
-- header flag, so it was set by hand (flags 3, group opacity 150, blend 1) and drawn by Aseprite again.
do
  local s = Sprite(16, 16)
  for i = 2, 9 do s:newEmptyFrame(i) end
  local group = s:newGroup()
  local all = { s.layers[1], s:newLayer(), s:newLayer(), s:newLayer(), s:newLayer() }
  all[3].parent, all[4].parent = group, group
  all[2].isVisible = false
  for f = 1, 9 do
    for i, layer in ipairs(all) do
      local cel = s:newCel(layer, f, image(s, 9, 9, function() return pc.rgba(i * 50, 255 - i * 40, (i * 90) % 256, 200) end), Point(i, (i * 3) % 7))
      cel.zIndex = f == 1 and 0 or ((f * 5 + i * f) % 7) - 3
    end
  end
  save(s, "order")
end

-- Tilemaps: every way a tile can be turned, empty tiles, a cel off the canvas and an opacity.
for _, mode in ipairs { "RGB", "INDEXED" } do
  local s = Sprite(40, 32, ColorMode[mode])
  if mode == "INDEXED" then
    local p = Palette(8)
    for i = 0, 7 do p:setColor(i, Color { r = i * 36, g = 255 - i * 30, b = (i * 90) % 256 }) end
    s:setPalette(p)
    s.transparentColor = 2
  end
  s:newEmptyFrame(2)
  local at = mode == "RGB" and function(x, y) return pc.rgba(x * 6, y * 8, (x * y) % 256, x % 5 == 0 and 120 or 255) end
    or function(x, y) return (x * 3 + y) % 8 end
  s:newCel(s.layers[1], 1, image(s, 40, 32, at), Point(0, 0))
  app.activeSprite = s
  app.activeLayer = s.layers[1]
  app.command.ConvertLayer { ui = false, to = "tilemap", gridBounds = Rectangle(0, 0, 8, 8) }
  local layer = s.layers[1]
  layer.opacity = 200
  local map = Image(ImageSpec { width = 5, height = 4, colorMode = ColorMode.TILEMAP })
  local flips = { 0, pc.TILE_XFLIP, pc.TILE_YFLIP, pc.TILE_DFLIP }
  for y = 0, 3 do for x = 0, 4 do
    local i = y * 5 + x
    local flags = (i & 1 ~= 0 and flips[2] or 0) | (i & 2 ~= 0 and flips[3] or 0) | (i & 4 ~= 0 and flips[4] or 0)
    map:drawPixel(x, y, i == 7 and 0 or pc.tile(i % 6 + 1, flags))
  end end
  s:newCel(layer, 2, map, Point(-3, 5))
  save(s, mode == "RGB" and "tilemap" or "tilemap-indexed")
end

-- Everything Pixel can keep: opened there and saved, nothing is lost.
do
  local s = Sprite(16, 12)
  s.gridBounds = Rectangle(2, 1, 8, 8)
  local colors = Palette(4)
  colors:setColor(0, Color { r = 0, g = 0, b = 0, a = 0 })
  colors:setColor(1, Color { r = 200, g = 40, b = 40 })
  colors:setColor(2, Color { r = 200, g = 40, b = 40 })
  colors:setColor(3, Color { r = 20, g = 90, b = 220 })
  s:setPalette(colors)
  s.layers[1].name = "Körper"
  s:newLayer().name = "shade"
  s:newLayer().name = "guide"
  for f = 2, 4 do s:newEmptyFrame() end
  for f = 1, 4 do
    s.frames[f].duration = f / 10
    s:newCel(s.layers[1], f, image(s, 5, 4, under), Point(f, 2))
    if f ~= 3 then s:newCel(s.layers[2], f, image(s, 16, 12, over)) end
  end
  s:newCel(s.layers[3], 1, image(s, 2, 2, over))
  s.layers[2].opacity = 101
  s.layers[2].isEditable = false
  s.layers[3].isVisible = false
  local walk = s:newTag(1, 3)
  walk.name = "walk"
  walk.aniDir = AniDir.PING_PONG
  walk.repeats = 2
  walk.color = Color { r = 254, g = 91, b = 89 }
  s:newTag(4, 4).name = "stand"
  save(s, "plain")
end

-- What Pixel can't keep and no other drawing here has.
do
  local s = Sprite(16, 16)
  s:newCel(s.layers[1], 1, image(s, 8, 8, over), Point(12, 12))
  s:newEmptyFrame()
  app.activeSprite = s
  s.layers[1].isContinuous = true
  app.range.layers = { s.layers[1] }
  app.range.frames = { s.frames[1], s.frames[2] }
  app.command.LinkCels()
  s.layers[1].data = "a note"
  s:newSlice(Rectangle(1, 1, 4, 4)).name = "hitbox"
  save(s, "extras")
end
