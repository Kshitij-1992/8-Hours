# 8 Hours

**Look like you slept all eight.** 8 Hours is a phone photo app that gives everyone in a picture brighter, smoother, well-rested skin.

![Night, morning and editing screens of 8 Hours](screenshots/8-hours.jpg)

## What it does

- Open or take a photo, then tap **Apply 8 hours**
- One sleep slider, from 0 to 8, sets the strength. 0 gives back the original photo
- Fine-tune five effects: Younger, Brighter, Glow, Fairer (which slides both ways, lighter or deeper) and Clean light
- Tap a face in a group photo to leave that person unedited
- Hold the photo to compare it with the original, then save a full-size copy

## Private by design

Photos are edited on your own device. They are never uploaded, and there is no account, tracking or server.

## How it works

1. **Find faces:** MediaPipe Face Mesh marks the face, eyes, lips and eyebrows.
2. **Find skin:** the app learns each person's skin colour from their cheeks and forehead. A person outline keeps walls and furniture out.
3. **Retouch:** ordinary image maths softens lines and dark circles but keeps real skin texture. Nothing is generated or redrawn.
4. **Clean the light:** the whites of the eyes show the colour of the lamp, so yellow indoor light can be removed from the whole photo.

| File | Job |
|---|---|
| `index.html`, `style.css` | Screens and design |
| `scene.js` | The night-to-morning start screen |
| `mask.js` | Finds faces and skin |
| `effects.js` | The retouching and clean-light effects |
| `app.js` | Opening, editing and saving photos |

It is plain HTML, CSS and JavaScript with no build step.

## Install it on an iPhone

Open the website in Safari, tap **Share**, then **Add to Home Screen**.

## Credits

- [MediaPipe](https://github.com/google-ai-edge/mediapipe) by Google, Apache License 2.0
- Fonts: Unbounded and Figtree, SIL Open Font License 1.1
- The two people on the start screen are AI-generated and are not real
- Built with the help of Claude

Details are in [`lib/NOTICE.txt`](lib/NOTICE.txt).
