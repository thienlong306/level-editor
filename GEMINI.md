# Level editor: guide for the agent that builds scenes

**Are you a chat on a web site (gemini.google.com) without access to the computer of the user?** Then you cannot run the commands below.
The user opens the web page of this tool, presses **✦ Gemini**, and pastes you a text and a picture of the scene. Answer in the form that
the text asks for. If the user has not pasted them yet, ask for that; do not invent places. The rules for a good scene below count for you too.

**Are you an agent that runs commands on the computer of the user?** Go on here.

You build and change the scenes of a hidden object game. Use the commands below. They check your input, keep the files in order and
draw a picture of the result, so you can see what you did.

**Do not edit `scene.json`, `scenes.json` or the `i18n` files of a scene by hand, and do not copy files into a scene folder.** The
commands do it, and they also make the icons and the thumbnail. The page of the level editor is for people; you do not need it.

## Commands

Run them in this folder. The first time: `npm install`, and write `local.json` with the place of the game:
`{ "scenes": "<path to the folder assets/scenes>" }`.

```
node cli/level.ts help
node cli/level.ts list
node cli/level.ts show  <scene>                     what is in it, with places and sizes
node cli/level.ts look  <scene> --out .scratch/look.png     a picture to look at
node cli/level.ts apply .scratch/ops.json --dry-run --out .scratch/look.png
node cli/level.ts apply .scratch/ops.json           does it and saves
node cli/level.ts check <scene>
node cli/level.ts schema add                        every field of one command
node cli/level.ts test                              the tests of the game, about a minute
```

The answer is JSON. An error is `{"error": "..."}` with exit code 1; it says what to correct, and **nothing was saved**. Put your
own files into `.scratch/` (git ignores it). Write the commands into a file; JSON inside a command line breaks in PowerShell.

## The way to work

1. `show` the scene, then `look` at it and **open the picture**. Never guess a place.
2. Write the commands into a file and run `apply --dry-run --out`. Open the picture: does each object stand on something, is it easy
   enough to see, does it cover another one?
3. Correct the file until it is right, then `apply` without `--dry-run`.
4. Go on until `problems` is empty, then run `test`. Finished means: all tests pass and you have looked at the last picture.

## A file of commands

```json
{ "scene": "scene_03_garden",
  "ops": [
    { "op": "new_scene", "type": "2d", "names": { "en": "The Garden", "vi": "Khu vườn" }, "files": { "background": "art/garden.png" } },
    { "op": "add", "id": "red_apple", "kind": "target", "names": { "en": "Red apple", "vi": "Táo đỏ" }, "box_2d": [610, 180, 690, 235], "files": { "image": "art/apple.png" } },
    { "op": "add", "id": "fg_bush", "kind": "piece", "box_2d": [700, 100, 900, 420], "files": { "image": "art/bush.png" } },
    { "op": "update", "id": "red_apple", "behind": ["fg_bush"] },
    { "op": "copy", "id": "red_apple", "box_2d": [300, 700, 380, 755] },
    { "op": "update", "id": "red_apple#1", "move": { "points": [ { "x": 1500, "y": 1380 } ], "speed": 30 } }
  ] }
```

The commands are `new_scene`, `scene`, `add`, `update`, `copy`, `remove` and `thumbnail`. Paths of files are relative to the folder of
the JSON file. `schema <command>` lists every field with its meaning.

## Places

- **`box_2d` is the easy way: `[ymin, xmin, ymax, xmax]`, 0 to 1000, from the top left corner** of the picture that `look` writes. It is
  the form in which you point at things in pictures. The tool turns it into the numbers of the game. The object is made to fit in it.
- `x` and `y` are the numbers of the game: the **middle** of the object, and in 2D **`y` counts from the bottom up**. The grid in the
  picture shows these numbers. Do not mix the two forms in one command.
- Use `look --clean` when the names hide what you want to see, but the numbers are the same.
- 3D: metres, 0, 0 is the middle of the floor, `x` to the right, `z` to the front, `y` up. The map is the room from above with the back
  at the top. `box_2d` gives `x` and `z` only; add `"drop": true` to stand it on what is below (or `y` for its height). The size comes
  from `scale`: `show` gives `model_size` in metres. Look from the sides too: `look <scene> --view front --out ...` (also right, back,
  left, `--turn`, `--tilt`, `--zoom`).

## Rules for a good scene

- A **target** is an object to find; a **piece** is decoration that can hide a part of a target. A scene needs at least 2 targets;
  8 to 16 are usual. Every target needs a name in English and in Vietnamese, best under 20 letters.
- Calm and fair: no timer, no losing, no pixel hunt. A target stays at least half visible (`visible_percent` in `show`), and its picture
  is not smaller than about 5 percent of the width of the scene. Harder means more objects, more cover and smaller objects, never hidden ones.
- An object stands on a floor, a shelf or a table, or hangs from something. It does not float, unless it flies.
- A 2D background is best 2048 x 2048 and never larger on a side. Keep targets away from the outer 5 percent. Pictures of objects have a
  see-through background and nothing of the scene in them.
- 3D: at most 400,000 triangles in the whole room, every copy counted. The checks count them.
- Ids: English, small letters, digits and `_`, for example `red_apple`; pieces begin with `fg_`. **Never change the id of a scene or an
  object, or the order of copies, in a scene that players have:** the progress is saved by them.
- Everything is original: no names, pictures or layouts from other games.

## Do not

- Do not commit, push or open a pull request unless the user asks for it.
- Do not change tests or the code of the game to make a scene pass. If a test refuses a good scene, tell the user instead.
- Deleted and replaced files go to `.trash/`. Leave that folder alone.
- If a person has the same scene open in the page, their next save is refused after yours. Tell them to load the scene again.

## Changing the tool itself

`README.md` describes the parts. `src/ops-schema.ts` holds the commands and their fields, `src/ops.ts` does them, `cli/` is the command
line. After a change run `npm run check` and `npm test` in this folder. A new field goes into the schema with a description; the help,
the checks and the error messages follow from it.
