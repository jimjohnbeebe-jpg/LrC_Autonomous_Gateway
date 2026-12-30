// What the evening script asks (evening-test.mjs shows it). Prompts stay plain ASCII, for the Windows clipboard.
// A step has "do" (by hand) or "prompt" (for Claude Desktop), then what to see and one question for Jim's eye.

export const CATALOG_NAME = "LrC-AVG-Checks-16";
/** Lightroom writes this beside the catalog it has open; the second line is its process number. */
export const CATALOG_LOCK = "D:\\LrC-AVG-Checks-16\\LrC-AVG-Checks-16.lrcat.lock";
export const MAIN_FOLDER = "D:\\Developer\\LrC_Autonomous_Gateway";
/** The commit the test build is made from. */
export const BUILD = "d7387d9";
export const BASH = "C:\\Program Files\\Git\\bin\\bash.exe";
export const BEFORE = "D:/LrC-AVG-Checks-16/evening/before.sh";
export const AFTER = "D:/LrC-AVG-Checks-16/evening/after.sh";
const EVENING = "D:\\LrC-AVG-Checks-16\\evening";

// From PC_FACTS.md: the photos of the learning try, and the two pictures.
const PHOTO_2 = "AVGtry-2-yours.NEF";
const PHOTO_3 = "AVGtry-3-check.NEF";
const BUILDING_PICTURE = `${EVENING}\\picture-1-building.jpg`;
const CROP_PICTURE = `${EVENING}\\picture-2-crop.jpg`;

export const JOBS = [
  {
    title: "Job 1: Claude learns from your hand",
    why: "A script has already made four edits on a test photo, each with Vibrance pulled down the same way. You make the fifth.",
    steps: [
      { do: `In Lightroom, the photo ${PHOTO_2} should be open in Develop. If it is not, press G, click the newest collection "AVG learning try" on the left, select the photo and press D.` },
      {
        fresh: true,
        prompt: "Edit the photo selected in Lightroom with the look landscape_golden_hour. Make one pass and leave Vibrance as the look sets it. Do not accept the edit yet, I want to move a slider first.",
        expect: "If Claude Desktop asks whether it may use an lrc-avg tool, choose Always allow; it asks once for each tool. Vibrance in Lightroom then stands at +10.",
        ask: "Does Vibrance stand at +10?",
      },
      { do: "Drag Vibrance to about 0 yourself." },
      {
        prompt: "I moved a slider. Accept the edit as it is now.",
        expect: "Claude ends the edit. It then says that you lowered Vibrance in the last 5 edits, every time (5 of 5), and asks whether to start lower from now on. It may ask about saving a look too; leave that one.",
        ask: "Did it ask about Vibrance, and count 5 of 5? (4 of 5 is a no: it missed your move)",
        endJobOnNo: "Noted. No need to look for the reason, I do that afterwards. The rest of this job depends on it, so we go on with the next one.",
      },
      { prompt: "Yes, remember that.", expect: "It says what it will do from now on." },
      { do: `Press G, select ${PHOTO_3} in the same collection, and press D.` },
      {
        fresh: true,
        prompt: "Edit the photo selected in Lightroom with the look landscape_golden_hour. Make one pass, leave Vibrance as it starts, then accept the edit.",
        expect: "Vibrance starts at +5 instead of +10, in a chat that never heard about it, and Claude says why.",
        ask: "Did it start at +5, and is this how you would want it to learn?",
      },
    ],
  },
  {
    title: "Job 2: A card comes in",
    why: "You tell Claude how you like to work, then choose from a card before anything is imported.",
    steps: [
      {
        fresh: true,
        prompt: "Remember how I work: I like calm, natural skies, never dramatic ones. And pictures for the web are 2400 pixels on the long edge.",
        expect: "Claude repeats what it will keep, in your words.",
        ask: "Did it keep both, the way you meant them?",
      },
      {
        prompt: `My card is in ${EVENING}\\card. Show me what is on it before you import anything. Keep bursts together and tell me which frame of each you would take.`,
        expect: "Numbered pictures, a burst as one cell. If you see no picture, click the tool box in the chat to open it.",
        ask: "Could you choose your photos from these pictures alone?",
      },
      {
        prompt: `Import the best frame of each burst and all the single photos, copied into ${EVENING}\\tonight with a folder for each day. Show me the plan first.`,
        expect: "A plan first. Answer yes if it is right. The photos then appear in Lightroom.",
        ask: "Are the photos you wanted in Lightroom, and only those?",
      },
    ],
  },
  {
    title: "Job 3: One photo, edited together",
    why: "You and Claude work on the same photo, and you take over a slider in between.",
    steps: [
      {
        do: "In Lightroom's Library, open the folder tonight and select one of its sunrise photos (their names begin with _OZ80), then press D. Take the one you like best.",
      },
      {
        prompt: "Edit the photo I selected. Bring out the light that is there and keep it believable. Stop after two passes and wait for me. Keep the edit open.",
        expect: "The sliders move in Lightroom, then Claude stops and asks you.",
        ask: "Is it going in a direction you like, with a calm sky?",
      },
      {
        do: "Now disagree with it: move one light slider in Lightroom clearly, such as Shadows, to where YOU want it.",
      },
      {
        prompt: "I changed something myself. Leave that as it is, make one more pass around it, then show me the original and every pass side by side.",
        expect: "Claude names your slider. The slider is still where you put it.",
        ask: "Did the new pass fit what you did?",
      },
      {
        prompt: "Take the color from pass 1 and the tone from the last pass. If that works, finish the edit.",
        expect: "One more pass, then the edit is finished.",
        ask: "Would you show this photo to a client?",
      },
    ],
  },
  {
    title: "Job 4: The rest of the set",
    why: "Your edit goes to the other photos of the same light, and the skies get one more touch.",
    steps: [
      {
        prompt: "Look at the photos in the folder of the one we just edited and split them into scenes by their light. Then give the other photos of that photo's scene its look. Show me the plan before you write anything.",
        // The second and third sentence go when both faults of 2026-12-30 are fixed in BUILD.
        expect: "A sheet with a row for each scene, then a plan. Answer yes if it is right. It may say that some photos came out too bright and offer a correction: answer yes. The photo you just edited may be missing on the sheet.",
        ask: "Do the photos of that scene now look like one set?",
      },
      {
        do: "In the folder tonight, select three or four of the sunrise photos.",
      },
      {
        prompt: "Calm the sky a little on the selected photos with a sky mask. Then show me on one of them exactly what the mask covers.",
        expect: "The skies change on all of them. One picture shows the mask in red.",
        ask: "At 100 %, is the edge between sky and land clean?",
      },
    ],
  },
  {
    title: "Job 5: Out to the client",
    why: "A new chat has to know what you said in job 2. One photo is wrong on purpose.",
    steps: [
      {
        do: "Pick one of the photos that got the look in job 4 and raise its Exposure by about 1.5, as if by accident. Then select all the sunrise photos in the folder tonight, that one included.",
      },
      {
        fresh: true,
        prompt: `Export the selected photos for the web, the way I like it, into ${EVENING}\\client. Keep a record, then check the files before I send them.`,
        expect: "Files of 2400 pixels, though this chat never heard the number. Then a sheet with files that stand out. It may ask whether to remember this as your usual export: say no.",
        ask: "Did it use 2400 pixels AND find the photo you spoiled?",
      },
      {
        prompt: "Good catch. Correct that one, show me the change first, and export it again in place of the wrong file.",
        expect: "The values before and after. Answer yes. The file in the folder is replaced.",
        ask: "Does the corrected photo fit the others now?",
      },
      {
        prompt: "That photo is final now. Lock it so that nobody edits it by accident, and tell me how I get it open again.",
        expect: "The photo is locked, and Claude names the place in Lightroom where only you can unlock it.",
        ask: "Could you unlock it yourself from that answer?",
      },
    ],
  },
  {
    title: "Job 6: Two pictures",
    why: "Only to look at. Both were made again after your last session, because you had found them wrong.",
    steps: [
      { open: BUILDING_PICTURE, do: "Look at the building in the picture that opens.", ask: "Does it stand straight after the correction?" },
      { open: CROP_PICTURE, do: "Look at the portrait in its different shapes.", ask: "Is the face whole in every shape that is not marked as cutting it?" },
    ],
  },
];

/** Ideas for free play: features the guided part does not touch. One is drawn at random, each once. */
export const IDEAS = [
  { name: "Same red everywhere", needs: "select 2 to 5 photos that share a colored thing", prompt: "Make the color of the most striking object the same in all the selected photos, as it is in the first one." },
  { name: "HDR without losing your edit", needs: "select one edited photo with bright light", prompt: "Turn on HDR for this photo, but keep the normal version looking like my edit. Show me both." },
  { name: "Which edit is it?", needs: "select one photo", prompt: "Show me this photo in three different moods side by side. Don't change the photo itself." },
  { name: "Sunset from first to last", needs: "edit the first and last photo of the folder sunset", prompt: "Blend the look smoothly from the first photo of the folder sunset to its last, for the photos between. Show me the plan first." },
  { name: "Lens Blur", needs: "select a photo with something near and something far", prompt: "Blur the background of this photo so that it looks like a fast portrait lens. Keep the subject sharp." },
  { name: "One color only", needs: "select one photo", prompt: "Shift only the orange tones of this photo a little toward red, and leave everything else alone." },
  { name: "Big print", needs: "select one photo", prompt: "I want to hang this photo at 24 x 36 inches. Is it good enough, and what would you do about it?" },
  { name: "What do I usually do?", needs: "select 20 or more edited photos", prompt: "What do I usually set on these photos? Tell me something about my style I may not know." },
  { name: "Health of the catalog", prompt: "Look through the whole catalog. What would you put in order first?" },
  { name: "Try before you write", needs: "select 5 photos", prompt: "What would a little more contrast and warmth do to these photos? Show me before you change anything." },
  { name: "Go back to it", prompt: "Select the photos I edited tonight and show me the first one before and after, in Lightroom." },
  { name: "Glow in the lights", needs: "select one photo with bright lights", prompt: "Add a soft warm glow to the lights in this photo, only as much as a viewer would not notice." },
  { name: "Be difficult", prompt: "Make it pop." },
  { name: "What it knows of you", prompt: "What do you remember about me, and where did you get it from?" },
];
