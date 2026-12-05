const admin = require("firebase-admin");
const { getFirestore } = require("firebase-admin/firestore");
const fs = require("fs");
const path = require("path");

const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
const app = admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});

const db = getFirestore(app, "ai-studio-android-tomhence-bcc46f79-1bc0-4dd6-802a-5f80b8eafecd");
const QUEUE_FILE = path.join(__dirname, "catbox_queue.json");

async function cleanupExpiredQuotes() {
  const now = admin.firestore.Timestamp.now();
  const snapshot = await db.collection("quotes").where("expiresAt", "<=", now).get();
  if (snapshot.empty) return;

  const batch = db.batch();
  snapshot.docs.forEach((doc) => batch.delete(doc.ref));
  await batch.commit();
  console.log(`Deleted ${snapshot.size} expired quotes.`);
}

async function run() {
  await cleanupExpiredQuotes();

  if (!fs.existsSync(QUEUE_FILE)) {
    console.log("No catbox_queue.json found yet.");
    return;
  }

  const queue = JSON.parse(fs.readFileSync(QUEUE_FILE, "utf8"));
  if (queue.length === 0) {
    console.log("Queue is empty.");
    return;
  }

  // প্রতি ১৫ মিনিটে ৩টা করে নতুন কোট Firestore-এ পাঠাবে
  const batchItems = queue.splice(0, 3);

  for (const item of batchItems) {
    const expiresAt = admin.firestore.Timestamp.fromMillis(Date.now() + 15 * 60 * 1000);
    await db.collection("quotes").add({
      type: "IMAGE",
      timeSlot: "ANYTIME",
      text: item.text,
      author: "Tom Hence Motivation",
      category: item.category,
      imageUrl: item.imageUrl,
      authorUid: "admin_automation",
      isSeeded: false,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      expiresAt: expiresAt,
    });
    console.log(`Synced to Firestore: ${item.imageUrl} [${item.category}]`);
  }

  fs.writeFileSync(QUEUE_FILE, JSON.stringify(queue, null, 2));
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
