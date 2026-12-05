const axios = require("axios");
const FormData = require("form-data");
const fs = require("fs");
const path = require("path");

const APIFY_TOKEN = process.env.APIFY_TOKEN;
const FB_GROUP_URL = "https://www.facebook.com/groups/tomhencemotivation";

const QUEUE_FILE = path.join(__dirname, "catbox_queue.json");
const SEEN_FILE = path.join(__dirname, "seen_posts.json");
const CATEGORIES = ["DISCIPLINE", "MINDSET", "RESILIENCE", "GRATITUDE", "SUCCESS", "MORNING", "NIGHT", "SELF_GROWTH"];

async function uploadBufferToCatbox(buffer, filename) {
  const form = new FormData();
  form.append("reqtype", "fileupload");
  form.append("fileToUpload", buffer, { filename });

  const res = await axios.post("https://catbox.moe/user/api.php", form, {
    headers: form.getHeaders(),
  });
  return res.data.trim();
}

function detectCategory(text = "") {
  const upper = text.toUpperCase();
  return (
    CATEGORIES.find((c) => upper.includes(c)) ||
    CATEGORIES[Math.floor(Math.random() * CATEGORIES.length)]
  );
}

// পোস্টের attachments বা media-র যেকোনো স্তর থেকে আসল ইমেজ URL খুঁজে বের করবে
function findPostImageUrl(obj) {
  if (!obj) return null;
  if (typeof obj === "string") {
    if (obj.startsWith("http") && (obj.includes("fbcdn.net") || obj.includes("scontent")) && !obj.includes("s50x50")) {
      return obj;
    }
    return null;
  }
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const found = findPostImageUrl(item);
      if (found) return found;
    }
  } else if (typeof obj === "object") {
    // হাই-রেজোলিউশন ইমেজ ফিল্ডগুলো আগে চেক করবে
    const priorityKeys = ["photo_image", "image", "thumbnail", "uri", "src", "url"];
    for (const key of priorityKeys) {
      if (obj[key]) {
        const found = findPostImageUrl(obj[key]);
        if (found) return found;
      }
    }
    for (const key of Object.keys(obj)) {
      if (["user", "profilePic", "topComments", "comments"].includes(key)) continue;
      const found = findPostImageUrl(obj[key]);
      if (found) return found;
    }
  }
  return null;
}

async function scrape() {
  if (!APIFY_TOKEN) throw new Error("APIFY_TOKEN is missing!");

  console.log("Calling Apify Facebook Groups Scraper...");
  const apifyUrl = `https://api.apify.com/v2/acts/apify~facebook-groups-scraper/run-sync-get-dataset-items?token=${APIFY_TOKEN}`;

  const { data: posts } = await axios.post(
    apifyUrl,
    {
      startUrls: [{ url: FB_GROUP_URL }],
      resultsLimit: 15,
    },
    { timeout: 180000 }
  );

  console.log("Total posts from Apify:", posts.length);

  let queue = fs.existsSync(QUEUE_FILE) ? JSON.parse(fs.readFileSync(QUEUE_FILE, "utf8")) : [];
  let seen = fs.existsSync(SEEN_FILE) ? JSON.parse(fs.readFileSync(SEEN_FILE, "utf8")) : [];

  let added = 0;

  for (const post of posts) {
    const postId = post.id || post.url;
    if (!postId || seen.includes(postId)) continue;

    // শুধু attachments আর media অংশে ইমেজ খুঁজবে
    const imgUrl = findPostImageUrl(post.attachments) || findPostImageUrl(post.media) || findPostImageUrl(post.imageUrl);
    if (!imgUrl) continue;

    try {
      const imgRes = await axios.get(imgUrl, { responseType: "arraybuffer" });
      const catboxUrl = await uploadBufferToCatbox(Buffer.from(imgRes.data), `fb_${Date.now()}.jpg`);

      const caption = (post.text || "").trim().slice(0, 220) || "Stay consistent. Small daily steps build unstoppable momentum.";
      queue.push({
        imageUrl: catboxUrl,
        text: caption,
        category: detectCategory(caption),
      });

      seen.push(postId);
      added++;
      console.log(`Queued: ${catboxUrl}`);
    } catch (err) {
      console.error(`Skip post ${postId}:`, err.message);
    }
  }

  fs.writeFileSync(QUEUE_FILE, JSON.stringify(queue, null, 2));
  fs.writeFileSync(SEEN_FILE, JSON.stringify(seen.slice(-500), null, 2));
  console.log(`Done! Added ${added} new images to catbox_queue.json`);
}

scrape().catch((err) => {
  console.error(err.response?.data || err.message);
  process.exit(1);
});
