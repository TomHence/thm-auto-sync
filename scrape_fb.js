const axios = require("axios");
const FormData = require("form-data");
const fs = require("fs");
const path = require("path");

const APIFY_TOKEN = process.env.APIFY_TOKEN;
const FB_GROUP_URL = "https://www.facebook.com/groups/tomhencemotivation";

const QUEUE_FILE = path.join(__dirname, "catbox_queue.json");
const SEEN_FILE = path.join(__dirname, "seen_posts.json");
const CATEGORIES = ["DISCIPLINE", "MINDSET", "RESILIENCE", "GRATITUDE", "SUCCESS", "MORNING", "NIGHT", "SELF_GROWTH"];

const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

// প্রথমে Catbox চেষ্টা করবে, 412 বা এরর এলে Tmpfiles.org-এ আপলোড করবে
async function uploadImage(buffer, filename) {
  try {
    const form = new FormData();
    form.append("reqtype", "fileupload");
    form.append("fileToUpload", buffer, { filename, contentType: "image/jpeg" });

    const res = await axios.post("https://catbox.moe/user/api.php", form, {
      headers: { ...form.getHeaders(), "User-Agent": BROWSER_UA },
      timeout: 30000,
    });
    const url = String(res.data).trim();
    if (url.startsWith("http")) return url;
  } catch (err) {
    console.log(`Catbox failed (${err.response?.status || err.message}), trying fallback...`);
  }

  // Fallback: tmpfiles.org (ডাইরেক্ট ইমেজ লিংক দেয়)
  const form2 = new FormData();
  form2.append("file", buffer, { filename, contentType: "image/jpeg" });
  const res2 = await axios.post("https://tmpfiles.org/api/v1/upload", form2, {
    headers: { ...form2.getHeaders(), "User-Agent": BROWSER_UA },
    timeout: 30000,
  });

  const rawUrl = res2.data?.data?.url;
  if (!rawUrl) throw new Error("Fallback upload failed");
  return rawUrl.replace("tmpfiles.org/", "tmpfiles.org/dl/");
}

function detectCategory(text = "") {
  const upper = text.toUpperCase();
  return (
    CATEGORIES.find((c) => upper.includes(c)) ||
    CATEGORIES[Math.floor(Math.random() * CATEGORIES.length)]
  );
}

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

    const imgUrl = findPostImageUrl(post.attachments) || findPostImageUrl(post.media) || findPostImageUrl(post.imageUrl);
    if (!imgUrl) continue;

    try {
      const imgRes = await axios.get(imgUrl, {
        responseType: "arraybuffer",
        headers: { "User-Agent": BROWSER_UA },
        timeout: 30000,
      });

      const publicUrl = await uploadImage(Buffer.from(imgRes.data), `fb_${Date.now()}.jpg`);

      const caption = (post.text || "").trim().slice(0, 220) || "Stay consistent. Small daily steps build unstoppable momentum.";
      queue.push({
        imageUrl: publicUrl,
        text: caption,
        category: detectCategory(caption),
      });

      seen.push(postId);
      added++;
      console.log(`Queued: ${publicUrl}`);
    } catch (err) {
      console.error(`Skip post ${postId}:`, err.response?.status || err.message);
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
