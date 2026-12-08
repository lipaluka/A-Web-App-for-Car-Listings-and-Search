require('dotenv').config();
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const path = require('path');
const pool = require('./db');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');

const app = express();
app.use(express.json());
app.use(session({
    secret: process.env.SESSION_SECRET || 'razvojni-secret-promijeni-me',
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', maxAge: 1000 * 60 * 60 * 8 }
}));
app.use(express.static(path.join(__dirname, '..', 'frontend')));

const UPLOADS_DIR = path.join(__dirname, 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
app.use('/uploads', express.static(UPLOADS_DIR, {
    setHeaders: res => res.set('X-Content-Type-Options', 'nosniff')
}));

const MAX_SLIKA = 15;
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: MAX_SLIKA }
});

function vrstaSlike(buf) {
    if (buf.length > 3 && buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'jpg';
    if (buf.length > 8 && buf.subarray(0, 8).equals(
        Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))) return 'png';
    if (buf.length > 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF'
        && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
    return null;
}

const NASLOVNA_SLIKA_SQL = `(SELECT sl.datoteka FROM slika_oglasa sl
    WHERE sl.oglas_id = o.id ORDER BY sl.redoslijed, sl.id LIMIT 1) AS naslovna_slika`;

const obrisiDatoteku = naziv =>
    fs.promises.unlink(path.join(UPLOADS_DIR, path.basename(naziv))).catch(() => {});

function trebaPrijavu(req, res, next) {
    if (!req.session.korisnik) {
        return res.status(401).json({ greska: 'Potrebna je prijava' });
    }
    next();
}

function trebaAdmina(req, res, next) {
    if (!req.session.korisnik || req.session.korisnik.uloga !== 'admin') {
        return res.status(403).json({ greska: 'Nemaš ovlasti' });
    }
    next();
}

app.post('/api/registracija', async (req, res) => {
    try {
        const ime = (req.body.ime || '').trim();
        const prezime = (req.body.prezime || '').trim();
        const email = (req.body.email || '').trim().toLowerCase();
        const telefon = (req.body.telefon || '').trim() || null;
        const lozinka = req.body.lozinka || '';

        if (!ime || !prezime || !email.includes('@') || lozinka.length < 8) {
            return res.status(400).json({
                greska: 'Unesi ime, prezime, ispravan email i lozinku od najmanje 8 znakova.'
            });
        }
        if (telefon && telefon.length > 20) {
            return res.status(400).json({ greska: 'Telefon je predug.' });
        }

        const postoji = await pool.query('SELECT 1 FROM korisnik WHERE email = $1', [email]);
        if (postoji.rows.length > 0) {
            return res.status(409).json({ greska: 'Račun s tim emailom već postoji.' });
        }

        const hash = await bcrypt.hash(lozinka, 10);
        const rezultat = await pool.query(
            `INSERT INTO korisnik (ime, prezime, email, lozinka_hash, telefon)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING id, ime, prezime, uloga`,
            [ime, prezime, email, hash, telefon]
        );

        req.session.korisnik = rezultat.rows[0];
        res.status(201).json({ korisnik: rezultat.rows[0] });
    } catch (err) {
        console.error(err);
        res.status(500).json({ greska: 'Greška na serveru' });
    }
});

app.post('/api/prijava', async (req, res) => {
    try {
        const email = (req.body.email || '').trim().toLowerCase();
        const lozinka = req.body.lozinka || '';

        const rezultat = await pool.query(
            'SELECT id, ime, prezime, uloga, lozinka_hash FROM korisnik WHERE email = $1',
            [email]
        );
        const redak = rezultat.rows[0];

        // Ista poruka za krivi email i krivu lozinku
        if (!redak || !(await bcrypt.compare(lozinka, redak.lozinka_hash))) {
            return res.status(401).json({ greska: 'Pogrešan email ili lozinka.' });
        }

        req.session.korisnik = {
            id: redak.id,
            ime: redak.ime,
            prezime: redak.prezime,
            uloga: redak.uloga
        };
        res.json({ korisnik: req.session.korisnik });
    } catch (err) {
        console.error(err);
        res.status(500).json({ greska: 'Greška na serveru' });
    }
});

app.post('/api/odjava', (req, res) => {
    req.session.destroy(() => {
        res.clearCookie('connect.sid');
        res.json({ ok: true });
    });
});

app.get('/api/ja', (req, res) => {
    res.json({ korisnik: req.session.korisnik || null });
});

app.get('/api/oglasi', async (req, res) => {
    try {
        const uvjeti = ['arhiviran_u IS NULL'];
        const vrijednosti = [];

        const dodaj = (uvjet, vrijednost) => {
            vrijednosti.push(vrijednost);
            uvjeti.push(uvjet.replace('?', '$' + vrijednosti.length));
        };

        const broj = v => {
            if (v === undefined || v === '') return null;
            const n = Number(v);
            return Number.isFinite(n) ? n : null;
        };

        const q = req.query;

        if (q.marka) dodaj('marka ILIKE ?', `%${q.marka}%`);
        if (q.model) dodaj('model ILIKE ?', `%${q.model}%`);
        if (q.gorivo)  dodaj('gorivo = ?',  q.gorivo);
        if (q.mjenjac) dodaj('mjenjac = ?', q.mjenjac);
        if (q.pogon)   dodaj('pogon = ?',   q.pogon);

        const rasponi = [
            ['cijena',      'cijena_od',  'cijena_do'],
            ['godina',      'godina_od',  'godina_do'],
            ['kilometraza', 'km_od',      'km_do'],
            ['snaga_kw',    'snaga_od',   'snaga_do'],
        ];
        for (const [stupac, odParam, doParam] of rasponi) {
            const od = broj(q[odParam]);
            const do_ = broj(q[doParam]);
            if (od !== null)  dodaj(`${stupac} >= ?`, od);
            if (do_ !== null) dodaj(`${stupac} <= ?`, do_);
        }

        const godina = broj(q.godina);
        if (godina !== null) dodaj('godina = ?', godina);

        const where = uvjeti.length ? 'WHERE ' + uvjeti.join(' AND ') : '';
        const rezultat = await pool.query(
            `SELECT o.*, ${NASLOVNA_SLIKA_SQL} FROM oglas o ${where} ORDER BY o.datum_objave DESC`,
            vrijednosti
        );
        res.json(rezultat.rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ greska: 'Greška na serveru' });
    }
});


const GORIVA = ['Benzin', 'Dizel', 'Hibrid', 'Električni', 'Plin'];
const MJENJACI = ['Ručni', 'Automatski'];
const POGONI = ['Prednji', 'Stražnji', '4x4'];

function procitajOglas(body) {
    const tekst = v => (typeof v === 'string' ? v.trim() : '');
    const cijeli = v => {
        if (v === undefined || v === null || v === '') return null;
        const n = Number(v);
        return Number.isInteger(n) ? n : NaN;
    };

    const marka = tekst(body.marka);
    const model = tekst(body.model);
    const opis = tekst(body.opis) || null;
    const godina = cijeli(body.godina);
    const kilometraza = cijeli(body.kilometraza);
    const snaga_kw = cijeli(body.snaga_kw);
    const cijena = body.cijena === '' ? NaN : Number(body.cijena);
    const { gorivo, mjenjac, pogon } = body;

    if (!marka || marka.length > 50) return { greska: 'Unesi marku (najviše 50 znakova).' };
    if (!model || model.length > 50) return { greska: 'Unesi model (najviše 50 znakova).' };

    const najvecaGodina = new Date().getFullYear() + 1;
    if (godina === null || Number.isNaN(godina) || godina < 1950 || godina > najvecaGodina) {
        return { greska: `Godina mora biti između 1950 i ${najvecaGodina}.` };
    }
    if (!Number.isFinite(cijena) || cijena < 0 || cijena > 99999999) {
        return { greska: 'Unesi ispravnu cijenu.' };
    }
    if (Number.isNaN(kilometraza) || (kilometraza !== null && (kilometraza < 0 || kilometraza > 3000000))) {
        return { greska: 'Kilometraža nije ispravna.' };
    }
    if (Number.isNaN(snaga_kw) || (snaga_kw !== null && (snaga_kw < 0 || snaga_kw > 5000))) {
        return { greska: 'Snaga nije ispravna.' };
    }
    if (!GORIVA.includes(gorivo))   return { greska: 'Odaberi gorivo.' };
    if (!MJENJACI.includes(mjenjac)) return { greska: 'Odaberi mjenjač.' };
    if (!POGONI.includes(pogon))    return { greska: 'Odaberi pogon.' };
    if (opis && opis.length > 5000) return { greska: 'Opis je predug.' };

    return {
        podaci: { marka, model, godina, cijena, kilometraza, snaga_kw, gorivo, mjenjac, pogon, opis }
    };
}

app.post('/api/oglasi', trebaPrijavu, async (req, res) => {
    try {
        const { greska, podaci } = procitajOglas(req.body);
        if (greska) return res.status(400).json({ greska });

        const rezultat = await pool.query(
            `INSERT INTO oglas
                (korisnik_id, marka, model, godina, cijena, kilometraza, snaga_kw, gorivo, mjenjac, pogon, opis)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
             RETURNING *`,
            [req.session.korisnik.id, podaci.marka, podaci.model, podaci.godina, podaci.cijena,
             podaci.kilometraza, podaci.snaga_kw, podaci.gorivo, podaci.mjenjac, podaci.pogon, podaci.opis]
        );
        res.status(201).json(rezultat.rows[0]);
    } catch (err) {
        console.error(err);
        res.status(500).json({ greska: 'Greška na serveru' });
    }
});

app.get('/api/moji-oglasi', trebaPrijavu, async (req, res) => {
    try {
        const rezultat = await pool.query(
            `SELECT o.*, ${NASLOVNA_SLIKA_SQL} FROM oglas o
            WHERE o.korisnik_id = $1 AND o.arhiviran_u IS NULL
            ORDER BY o.datum_objave DESC`,
            [req.session.korisnik.id]
        );
        res.json(rezultat.rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ greska: 'Greška na serveru' });
    }
});

app.get('/api/oglasi/:id', async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id)) return res.status(400).json({ greska: 'Neispravan id' });

        const rezultat = await pool.query('SELECT * FROM oglas WHERE id = $1', [id]);
        if (rezultat.rows.length === 0) return res.status(404).json({ greska: 'Oglas ne postoji' });

        const oglas = rezultat.rows[0];
        const k = req.session.korisnik;
        if (oglas.arhiviran_u && !(k && (k.uloga === 'admin' || k.id === oglas.korisnik_id))) {
            return res.status(404).json({ greska: 'Oglas ne postoji' });
        }

        const slike = await pool.query(
            'SELECT id, datoteka FROM slika_oglasa WHERE oglas_id = $1 ORDER BY redoslijed, id',
            [id]
        );
        oglas.slike = slike.rows;
        res.json(oglas);
    } catch (err) {
        console.error(err);
        res.status(500).json({ greska: 'Greška na serveru' });
    }
});

app.put('/api/oglasi/:id', trebaPrijavu, async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id)) return res.status(400).json({ greska: 'Neispravan id' });

        const { greska, podaci } = procitajOglas(req.body);
        if (greska) return res.status(400).json({ greska });

        const rezultat = await pool.query(
            `UPDATE oglas SET
                marka = $1, model = $2, godina = $3, cijena = $4, kilometraza = $5,
                snaga_kw = $6, gorivo = $7, mjenjac = $8, pogon = $9, opis = $10
             WHERE id = $11 AND korisnik_id = $12 AND arhiviran_u IS NULL
             RETURNING *`,
            [podaci.marka, podaci.model, podaci.godina, podaci.cijena, podaci.kilometraza,
             podaci.snaga_kw, podaci.gorivo, podaci.mjenjac, podaci.pogon, podaci.opis,
             id, req.session.korisnik.id]
        );

        if (rezultat.rows.length === 0) {
            const o = rezultat.rows[0];
            const k = req.session.korisnik;
            if (o.arhiviran_u && !(k && (k.uloga === 'admin' || k.id === o.korisnik_id))) {
                return res.status(404).json({ greska: 'Oglas ne postoji' });
            }
            
        }
        res.json(rezultat.rows[0]);
    } catch (err) {
        console.error(err);
        res.status(500).json({ greska: 'Greška na serveru' });
    }
});


const asinkrono = fn => (req, res) => fn(req, res).catch(err => {
    console.error(err);
    res.status(500).json({ greska: 'Greška na serveru' });
});

const idIzParametra = req => {
    const id = Number(req.params.id);
    return Number.isInteger(id) ? id : null;
};

const ADMIN_OGLASI_SQL = `
    SELECT o.id, o.marka, o.model, o.godina, o.cijena, o.datum_objave, o.arhiviran_u,
           k.ime, k.prezime, k.email
    FROM oglas o JOIN korisnik k ON k.id = o.korisnik_id`;

app.get('/api/admin/oglasi', trebaAdmina, asinkrono(async (req, res) => {
    const r = await pool.query(`${ADMIN_OGLASI_SQL}
        WHERE o.arhiviran_u IS NULL ORDER BY o.datum_objave DESC`);
    res.json(r.rows);
}));

app.get('/api/admin/arhiva', trebaAdmina, asinkrono(async (req, res) => {
    const r = await pool.query(`${ADMIN_OGLASI_SQL}
        WHERE o.arhiviran_u IS NOT NULL ORDER BY o.arhiviran_u DESC`);
    res.json(r.rows);
}));

app.post('/api/admin/oglasi/:id/arhiviraj', trebaAdmina, asinkrono(async (req, res) => {
    const id = idIzParametra(req);
    if (id === null) return res.status(400).json({ greska: 'Neispravan id' });

    const r = await pool.query(
        'UPDATE oglas SET arhiviran_u = NOW() WHERE id = $1 AND arhiviran_u IS NULL', [id]);
    if (r.rowCount === 0) return res.status(404).json({ greska: 'Oglas nije pronađen' });
    res.json({ ok: true });
}));

app.post('/api/admin/oglasi/:id/vrati', trebaAdmina, asinkrono(async (req, res) => {
    const id = idIzParametra(req);
    if (id === null) return res.status(400).json({ greska: 'Neispravan id' });

    const r = await pool.query(
        'UPDATE oglas SET arhiviran_u = NULL WHERE id = $1 AND arhiviran_u IS NOT NULL', [id]);
    if (r.rowCount === 0) return res.status(404).json({ greska: 'Oglas nije u arhivi' });
    res.json({ ok: true });
}));

app.delete('/api/admin/oglasi/:id', trebaAdmina, asinkrono(async (req, res) => {
    const id = idIzParametra(req);
    if (id === null) return res.status(400).json({ greska: 'Neispravan id' });

    const slike = await pool.query(
        'SELECT datoteka FROM slika_oglasa WHERE oglas_id = $1', [id]);
    const r = await pool.query(
        'DELETE FROM oglas WHERE id = $1 AND arhiviran_u IS NOT NULL', [id]);
    if (r.rowCount === 0) return res.status(404).json({ greska: 'Oglas nije u arhivi' });

    await Promise.all(slike.rows.map(s => obrisiDatoteku(s.datoteka)));
    res.json({ ok: true });
}));

app.get('/api/admin/korisnici', trebaAdmina, asinkrono(async (req, res) => {
    const r = await pool.query(`
        SELECT k.id, k.ime, k.prezime, k.email, k.telefon, k.uloga,
               COUNT(o.id) FILTER (WHERE o.arhiviran_u IS NULL) AS broj_oglasa
        FROM korisnik k LEFT JOIN oglas o ON o.korisnik_id = k.id
        GROUP BY k.id ORDER BY k.id`);
    res.json(r.rows);
}));


app.get('/api/spremljeni', trebaPrijavu, asinkrono(async (req, res) => {
    const r = await pool.query(
        `SELECT o.*
         FROM spremljeni_oglas s JOIN oglas o ON o.id = s.oglas_id
         WHERE s.korisnik_id = $1 AND o.arhiviran_u IS NULL
         ORDER BY s.datum_spremanja DESC`,
        [req.session.korisnik.id]
    );
    res.json(r.rows);
}));

app.get('/api/spremljeni/ids', trebaPrijavu, asinkrono(async (req, res) => {
    const r = await pool.query(
        'SELECT oglas_id FROM spremljeni_oglas WHERE korisnik_id = $1',
        [req.session.korisnik.id]
    );
    res.json(r.rows.map(red => red.oglas_id));
}));

app.post('/api/spremljeni/:id', trebaPrijavu, asinkrono(async (req, res) => {
    const id = idIzParametra(req);
    if (id === null) return res.status(400).json({ greska: 'Neispravan id' });

    const postoji = await pool.query(
        'SELECT 1 FROM oglas WHERE id = $1 AND arhiviran_u IS NULL', [id]);
    if (postoji.rows.length === 0) {
        return res.status(404).json({ greska: 'Oglas ne postoji' });
    }

    await pool.query(
        `INSERT INTO spremljeni_oglas (korisnik_id, oglas_id)
         VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [req.session.korisnik.id, id]
    );
    res.status(201).json({ ok: true });
}));

app.delete('/api/spremljeni/:id', trebaPrijavu, asinkrono(async (req, res) => {
    const id = idIzParametra(req);
    if (id === null) return res.status(400).json({ greska: 'Neispravan id' });

    await pool.query(
        'DELETE FROM spremljeni_oglas WHERE korisnik_id = $1 AND oglas_id = $2',
        [req.session.korisnik.id, id]
    );
    res.json({ ok: true });
}));

app.post('/api/oglasi/:id/slike', trebaPrijavu, (req, res, next) => {
    upload.array('slike', MAX_SLIKA)(req, res, err => {
        if (!err) return next();
        const poruke = {
            LIMIT_FILE_SIZE: 'Svaka slika smije imati najviše 5 MB.',
            LIMIT_FILE_COUNT: `Najviše ${MAX_SLIKA} slika odjednom.`,
            LIMIT_UNEXPECTED_FILE: `Najviše ${MAX_SLIKA} slika odjednom.`
        };
        res.status(400).json({ greska: poruke[err.code] || 'Greška pri učitavanju slika.' });
    });
}, asinkrono(async (req, res) => {
    const id = idIzParametra(req);
    if (id === null) return res.status(400).json({ greska: 'Neispravan id' });

    const datoteke = req.files || [];
    if (datoteke.length === 0) {
        return res.status(400).json({ greska: 'Nisi odabrao nijednu sliku.' });
    }

    const oglas = await pool.query(
        'SELECT 1 FROM oglas WHERE id = $1 AND korisnik_id = $2 AND arhiviran_u IS NULL',
        [id, req.session.korisnik.id]
    );
    if (oglas.rows.length === 0) {
        return res.status(404).json({ greska: 'Oglas ne postoji ili nije tvoj.' });
    }

    const stanje = await pool.query(
        'SELECT COUNT(*)::int AS n, COALESCE(MAX(redoslijed), 0) AS zadnji FROM slika_oglasa WHERE oglas_id = $1',
        [id]
    );
    const { n, zadnji } = stanje.rows[0];
    if (n + datoteke.length > MAX_SLIKA) {
        return res.status(400).json({
            greska: `Oglas može imati najviše ${MAX_SLIKA} slika (već ima ${n}).`
        });
    }

    const vrste = datoteke.map(d => vrstaSlike(d.buffer));
    if (vrste.includes(null)) {
        return res.status(400).json({ greska: 'Dopuštene su samo JPG, PNG i WebP slike.' });
    }

    const nazivi = [];
    try {
        for (let i = 0; i < datoteke.length; i++) {
            const naziv = `${crypto.randomUUID()}.${vrste[i]}`;
            await fs.promises.writeFile(path.join(UPLOADS_DIR, naziv), datoteke[i].buffer);
            nazivi.push(naziv);
        }

        const spremljene = [];
        for (let i = 0; i < nazivi.length; i++) {
            const r = await pool.query(
                `INSERT INTO slika_oglasa (oglas_id, datoteka, redoslijed)
                 VALUES ($1, $2, $3) RETURNING id, datoteka`,
                [id, nazivi[i], zadnji + i + 1]
            );
            spremljene.push(r.rows[0]);
        }
        res.status(201).json({ slike: spremljene });
    } catch (err) {
        await Promise.all(nazivi.map(obrisiDatoteku)); 
        throw err;
    }
}));

app.delete('/api/oglasi/:id/slike/:slikaId', trebaPrijavu, asinkrono(async (req, res) => {
    const id = idIzParametra(req);
    const slikaId = Number(req.params.slikaId);
    if (id === null || !Number.isInteger(slikaId)) {
        return res.status(400).json({ greska: 'Neispravan id' });
    }

    const r = await pool.query(
        `DELETE FROM slika_oglasa s USING oglas o
         WHERE s.id = $1 AND s.oglas_id = $2 AND o.id = s.oglas_id AND o.korisnik_id = $3
         RETURNING s.datoteka`,
        [slikaId, id, req.session.korisnik.id]
    );
    if (r.rowCount === 0) return res.status(404).json({ greska: 'Slika nije pronađena' });

    await obrisiDatoteku(r.rows[0].datoteka);
    res.json({ ok: true });
}));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server radi na http://localhost:${PORT}`));