const express = require("express");
const mysql = require("mysql2");
const cors = require("cors");

const app = express();
app.use(cors({
  origin: "*", // Tüm cihazlardan istek kabul
}));
app.use(express.json());

// ===============================
// MYSQL BAĞLANTI
// ===============================
const db = mysql.createConnection({
  host: process.env.MYSQLHOST,
  user: process.env.MYSQLUSER,
  password: process.env.MYSQLPASSWORD,
  database: process.env.MYSQLDATABASE,
  port: process.env.MYSQLPORT
});

// Test bağlantısı
db.query("SELECT 1", (err, result) => {
  if (err) {
    console.error("MySQL bağlantı hatası:", err.code, err.message);
  } else {
    console.log("MySQL çalışıyor!", result);
  }
});

// ===============================
// TEST ENDPOINT
// ===============================
app.get("/api/test", (req, res) => {
  res.json({ message: "API çalışıyor!" });
});

// ===============================
// TÜM ÜRETİM KAYITLARI
// ===============================
app.get("/api/uretim", (req, res) => {
  db.query("SELECT * FROM uretim_hareketleri ORDER BY hareket_id DESC", (err, results) => {
    if (err) return res.status(500).json({ error: err });
    res.json(results);
  });
});


// ===============================
// OPERASYONLAR (İŞ EMİRLERİ İÇİN)
// ===============================
app.get("/api/operasyonlar", (req, res) => {

  console.log("OPERASYONLAR ÇAĞRILDI");

  const sql = `
SELECT DISTINCT o.operasyon_no
FROM operasyon_is_emirleri o
WHERE o.operasyon_no IS NOT NULL
  AND o.operasyon_no != ''
  AND o.operasyon_no NOT IN
  (
      SELECT is_emri_no
      FROM uretim_hareketleri
      WHERE durum = 'Tamamlandı'
  )
ORDER BY o.operasyon_no ASC
`;

  db.query(sql, (err, results) => {

    console.log("ERR =", err);
    console.log("RESULTS =", results);

    if (err) {
      return res.status(500).json(err);
    }

    res.json(results);
  });
});

app.get("/api/istasyonlar", (req, res) => {
  db.query("SELECT DISTINCT istasyon_adi FROM istasyonlar", (err, results) => {
    if (err) return res.status(500).json({ error: err });
    res.json(results);
  });
});


app.get("/api/islem-merkezleri", (req, res) => {
  console.log("İşlem merkezleri isteği geldi..."); // Terminale yazar
  
  db.query("SELECT DISTINCT merkez_adi FROM islem_merkezleri", (err, results) => {
    if (err) {
      console.error("SQL HATASI:", err); // Hatayı terminalde görmeni sağlar
      return res.status(500).json({ error: err.message });
    }
    
    console.log("Dönen sonuçlar:", results); // Veri gelip gelmediğini kontrol et
    res.json(results);
  });
});
app.get("/api/calisanlar", (req, res) => {
  db.query(
    "SELECT CONCAT(ad, ' ', soyad) AS ad_soyad FROM calisanlar",
    (err, result) => {
      if (err) {
        res.status(500).json(err);
      } else {
        res.json(result);
      }
    }
  );
});

app.get("/api/duruslar", (req, res) => {
  db.query("SELECT DISTINCT durus_adi FROM durus_nedenleri", (err, results) => {
    if (err) return res.status(500).json({ error: err });
    res.json(results);
  });
});
// ===============================
// AKTİF İŞ GETİR
// ===============================
app.get("/api/aktif-is/:isEmri", (req, res) => {
  const { isEmri } = req.params;

  // Sorguda TIMESTAMPDIFF kullanmıyoruz! Veritabanında ne yazıyorsa temizce onu çekiyoruz.
  const sql = `
    SELECT 
      baslama_zamani AS baslangic,
      bitis_zamani AS bitis,
      IFNULL(durus_suresi, 0) AS durus_suresi,
      durus_nedeni,
      IFNULL(sure_dakika, 0) AS toplam_sure
    FROM uretim_hareketleri
    WHERE is_emri_no = ?
    ORDER BY hareket_id DESC LIMIT 1
  `;

  db.query(sql, [isEmri], (err, rows) => {
    if (err) return res.status(500).json(err);
    if (rows.length === 0) return res.status(404).json({ message: "Kayıt bulunamadı" });
    res.json(rows[0]);
  });
});

// ===============================
// İŞ BAŞLAT
// ===============================
app.post("/api/is-baslat", (req, res) => {
  const {
    is_emri_no,
    istasyon,
    islem_merkezi,
    calisan
  } = req.body;

  // Kolonlara 'durum' eklendi, VALUES kısmına da son ? parametresi eklendi
  const sql = `
    INSERT INTO uretim_hareketleri
    (
      is_emri_no,
      istasyon,
      islem_merkezi,
      calisan,
      baslama_zamani,
      durum
    )
    VALUES (?, ?, ?, ?, NOW(), ?)
  `;

  // Diziye en son parametre olarak 'Aktif' string değerini gönderiyoruz
  db.query(
    sql,
    [is_emri_no, istasyon, islem_merkezi, calisan, 'Çalışıyor'],
    (err, result) => {

      if (err) {
        console.log(err);
        return res.status(500).json(err);
      }

      res.json({
        message: "İş başlatıldı",
        id: result.insertId
      });

    }
  );
});


// ===============================
// İŞ DURDUR
// ===============================
app.post("/api/durus-ekle", (req, res) => {

  const { id, durus_nedeni } = req.body;

  const sql = `
    UPDATE uretim_hareketleri
    SET durus_nedeni = ?
    WHERE hareket_id = ?
  `;

  db.query(sql, [durus_nedeni, id], (err) => {

    if (err) {
      return res.status(500).json(err);
    }

    res.json({
      message: "Duruş nedeni kaydedildi"
    });

  });

});

// Sunucu hafızasında her bir hareket_id'nin duraklatılma anını tutacak güvenli bir obje
let durusZamanlari = {};

// 1. İŞ EMRİ DURDUR
// ===============================
// 1. İŞ EMRİ DURDUR (GÜNCELLENDİ)
// ===============================
app.post("/api/is-durdur", (req, res) => {
  const { id, durus_nedeni } = req.body;
  
  if (!id) {
    console.log("HATA: Durdurma isteğinde hareket ID'si gelmedi!");
    return res.status(400).json({ error: "Hareket ID (id) zorunludur." });
  }

  console.log(`=== HAREKET ID: ${id} DURDURULDU ===`);
  
  // Milisaniye cinsinden duraklatılma anını hafızaya alıyoruz
  durusZamanlari[id] = Date.now(); 

  const sql = `
    UPDATE uretim_hareketleri 
    SET 
      durus_nedeni = ?, 
      durum = 'Duraklatıldı', 
      bitis_zamani = NOW() 
    WHERE hareket_id = ?
  `;
  db.query(sql, [durus_nedeni, id], (err, result) => {
    if (err) return res.status(500).json(err);
    res.json({ message: "İş durduruldu.", id: id });
  });
});

// ===============================
// 2. İŞ EMRİ DEVAM ET (GÜNCELLENDİ)
// ===============================
app.post("/api/is-devam", (req, res) => {
  const { id } = req.body; 
  
  if (!id) {
    console.log("HATA: Devam etme isteğinde hareket ID'si gelmedi!");
    return res.status(400).json({ error: "Hareket ID (id) zorunludur." });
  }

  console.log(`=== HAREKET ID: ${id} DEVAM ETTİRİLİYOR ===`);

  let hesaplananDurusDakika = 0;

  if (durusZamanlari[id]) {
    const suAn = Date.now();
    const gecenSaniye = (suAn - durusZamanlari[id]) / 1000;
    hesaplananDurusDakika = gecenSaniye / 60.0;
    delete durusZamanlari[id]; // Hafızayı temizle
  } else {
    console.log(`UYARI: Hafızada ID ${id} için duruş başlama zamanı bulunamadı!`);
  }

  const sql = `
    UPDATE uretim_hareketleri 
    SET 
      durum = 'Çalışıyor',
      durus_suresi = IFNULL(durus_suresi, 0) + ?,
      bitis_zamani = NULL 
    WHERE hareket_id = ?
  `;

  db.query(sql, [hesaplananDurusDakika, id], (err, result) => {
    if (err) return res.status(500).json(err);
    res.json({ message: "İş devam ediyor, süre eklendi.", id: id });
  });
});

// ===============================
// 3. İŞ EMRİ BİTİR (GÜNCELLENDİ)
// ===============================
app.post("/api/is-bitir", (req, res) => {
  const { is_emri_no, uretim_miktari, fire_miktari } = req.body;
  const uretim = parseInt(uretim_miktari, 10) || 0;
  const fire = parseInt(fire_miktari, 10) || 0;

  console.log("========== IS BITIR TETIKLENDI ==========", is_emri_no);

  // Hem durdurulan hem de çalışan işleri kapatabilmek için esnek sorgu
  const kontrolSql = `
    SELECT hareket_id, durum, bitis_zamani, IFNULL(durus_suresi, 0) AS mevcut_durus 
    FROM uretim_hareketleri 
    WHERE is_emri_no = ? 
       OR is_emri_no = (SELECT DISTINCT ana_is_emri FROM operasyon_is_emirleri WHERE operasyon_no = ? LIMIT 1)
    ORDER BY hareket_id DESC LIMIT 1
  `;

  db.query(kontrolSql, [is_emri_no, is_emri_no], (err, rows) => {
    if (err || rows.length === 0) {
      console.log("Kontrol hatası veya kayıt bulunamadı:", err);
      return res.status(500).json({ error: "Aktif kayıt bulunamadı." });
    }

    const aktifKayit = rows[0];
    let nihaiDurusSuresi = aktifKayit.mevcut_durus;

    // Eğer iş 'Duraklatıldı' durumunda bitiriliyorsa, aradaki son duruş süresini de ekle
    if (aktifKayit.durum === 'Duraklatıldı' && aktifKayit.bitis_zamani) {
      const durusBaslangic = new Date(aktifKayit.bitis_zamani);
      const suAn = new Date();
      const farkSaniye = Math.max(0, (suAn - durusBaslangic) / 1000);
      nihaiDurusSuresi += (farkSaniye / 60.0);
    }

    const updateSql = `
  UPDATE uretim_hareketleri
  SET
    durum = 'Tamamlandı',
    uretim_miktari = ?,
    fire_miktari = ?,
    durus_suresi = ?,
    sure_dakika = (TIMESTAMPDIFF(SECOND, baslama_zamani, NOW()) / 60.0),
    bitis_zamani = NOW()
  WHERE hareket_id = ?
`;

    db.query(updateSql,  [uretim, fire, nihaiDurusSuresi, aktifKayit.hareket_id], (err2, result) => {
      if (err2) {
        console.log("Güncelleme SQL hatası:", err2);
        return res.status(500).json(err2);
      }
      res.json({ message: "İş başarıyla bitirildi, tüm süreler eşitlendi." });
    });
  });
});

// ===============================
// OPERATÖR KAYIT / GİRİŞ
// ===============================
app.post("/operator-kayit", (req, res) => {
  const { ad, sifre } = req.body;

  const kontrolSql = "SELECT * FROM kullanicilar WHERE kullanici_adi = ?";

  db.query(kontrolSql, [ad], (err, results) => {
    if (err) return res.status(500).json(err);
    if (results.length > 0) {
      return res.json({ message: "Bu kullanıcı zaten var" });
    }

    const insertSql =
      "INSERT INTO kullanicilar (kullanici_adi, sifre, rol) VALUES (?, ?, ?)";

    db.query(insertSql, [ad, sifre, "operator"], (err, result) => {
      if (err) return res.json({ message: "Kayıt başarısız" });
      res.json({ message: "Kullanıcı başarıyla kaydedildi" });
    });
  });
});

app.post("/operator-giris", (req, res) => {
  const { ad, sifre } = req.body;

  const sql = "SELECT * FROM kullanicilar WHERE kullanici_adi = ? AND sifre = ?";

  db.query(sql, [ad, sifre], (err, results) => {
    if (err) return res.json({ success: false, message: "Sunucu hatası" });

    if (results.length > 0) {
      res.json({ success: true });
    } else {
      res.json({ success: false, message: "Kullanıcı bulunamadı" });
    }
  });
});

// ===============================
// SERVER
// ===============================
app.listen(3000, "0.0.0.0", () => {
  console.log("Server 3000 portunda çalışıyor");
  console.log("YENI SERVER AKTIF");
});