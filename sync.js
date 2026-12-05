const admin = require("firebase-admin");
const { getFirestore } = require("firebase-admin/firestore");
const axios = require("axios");
const FormData = require("form-data");
const fs = require("fs");
const path = require("path");

const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});

// তোমার AI Studio-র কাস্টম Firestore ডাটাবেস আইডি
const db = getFirestore("ai-studio-android-tomhence-bcc46f79-1bc0-4dd6-802a-5f80b8eafecd");

const QUEUE_DIR = path.join(__dirname, "quotes_queue");
const CATEGORIES = ["DISCIPLINE", "MINDSET", "RESILIENCE", "GRATITUDE", "SUCCESS", "MORNING", "NIGHT", "SELF_GROWTH"];

async function uploadToCatbox(filePath) {
  const form = new FormData();
  form.append("reqtype", "fileupload");
  form.append("fileToUpload", fs.createReadStream(filePath));

  const res = await axios.post("https://catbox.moe/user/api.php", form, {
    headers: form.getHeaders(),
  });
  return res.data.trim();
}

async function cleanupExpiredQuotes() {
  const now = admin.firestore.Timestamp.now();
  const snapshot = await db
    .collection("quotes")
    .where("expiresAt", "<=", now)
    .get();

  if (snapshot.empty) return;

  const batch = db.batch();
  snapshot.docs.forEach((doc) => batch.delete(doc.ref));
  await batch.commit();
  console.log(`Deleted ${snapshot.size} expired quotes.`);
}

async function run() {
  await cleanupExpiredQuotes();

  if (!fs.existsSync(QUEUE_DIR)) {
    console.log("No quotes_queue folder found.");
    return;
  }

  const files = fs
    .readdirSync(QUEUE_DIR)
    .filter((f) => /\.(jpg|jpeg|png|webp)$/i.test(f));

  if (files.length === 0) {
    console.log("No new images to upload.");
    return;
  }

  // প্রতি ১৫ মিনিটে সর্বোচ্চ ৩টা নতুন ইমেজ আপলোড করবে
  const batchFiles = files.slice(0, 3);

  for (const file of batchFiles) {
    const filePath = path.join(QUEUE_DIR, file);
    try {
      const publicUrl = await uploadToCatbox(filePath);
      const expiresAt = admin.firestore.Timestamp.fromMillis(Date.now() + 15 * 60 * 1000);

      const matchedCat =
        CATEGORIES.find((c) => file.toUpperCase().includes(c)) ||
        CATEGORIES[Math.floor(Math.random() * CATEGORIES.length)];

      await db.collection("quotes").add({
        type: "IMAGE",
        timeSlot: "ANYTIME",
        text: "Stay consistent. Small daily steps build unstoppable momentum.",
        author: "Tom Hence Motivation",
        category: matchedCat,
        imageUrl: publicUrl,
        authorUid: "admin_automation",
        isSeeded: false,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        expiresAt: expiresAt,
      });

      console.log(`Synced: ${file} -> ${publicUrl} [${matchedCat}]`);
      fs.unlinkSync(filePath);
    } catch (err) {
      console.error(`Failed for ${file}:`, err.message);
    }
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
