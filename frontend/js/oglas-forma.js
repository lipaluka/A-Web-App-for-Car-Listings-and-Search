const forma = document.getElementById('forma-oglas');
const poruka = document.getElementById('poruka-oglas');
const naslov = document.getElementById('naslov');
const gumbSpremi = document.getElementById('gumb-spremi');
const unosSlika = document.getElementById('slike');
const pregled = document.getElementById('pregled-slika');
const brojac = document.getElementById('brojac-slika');

const MAX_SLIKA = 15;
const MAX_VELICINA = 5 * 1024 * 1024;
const DOZVOLJENI_TIPOVI = ['image/jpeg', 'image/png', 'image/webp'];

let idOglasa = new URLSearchParams(window.location.search).get('id');

let postojece = [];  
let odabrane = [];   

function prebaciUNacinUredivanja() {
    naslov.textContent = 'Uredi oglas';
    gumbSpremi.textContent = 'Spremi promjene';
}

function napraviSlicicu(izvor, alt, naUkloni) {
    const okvir = document.createElement('div');
    okvir.className = 'slicica';

    const slika = document.createElement('img');
    slika.src = izvor;
    slika.alt = alt;

    const ukloni = document.createElement('button');
    ukloni.type = 'button';
    ukloni.textContent = '✕';
    ukloni.setAttribute('aria-label', 'Ukloni sliku');
    ukloni.addEventListener('click', naUkloni);

    okvir.append(slika, ukloni);
    return okvir;
}

function prikaziPregled() {
    pregled.textContent = '';

    postojece.forEach(slika => {
        pregled.append(napraviSlicicu(
            `/uploads/${encodeURIComponent(slika.datoteka)}`,
            'Slika oglasa',
            () => obrisiPostojecu(slika)
        ));
    });

    odabrane.forEach((datoteka, i) => {
        const adresa = URL.createObjectURL(datoteka);
        pregled.append(napraviSlicicu(adresa, datoteka.name, () => {
            URL.revokeObjectURL(adresa);
            odabrane.splice(i, 1);
            prikaziPregled();
        }));
    });

    brojac.textContent = `${postojece.length + odabrane.length} / ${MAX_SLIKA} slika`;
}

async function obrisiPostojecu(slika) {
    if (!confirm('Obrisati ovu sliku?')) return;
    try {
        const odgovor = await fetch(`/api/oglasi/${idOglasa}/slike/${slika.id}`, { method: 'DELETE' });
        if (!odgovor.ok) throw new Error();
        postojece = postojece.filter(s => s.id !== slika.id);
        prikaziPregled();
    } catch (err) {
        poruka.textContent = 'Brisanje slike nije uspjelo.';
    }
}

unosSlika.addEventListener('change', () => {
    poruka.textContent = '';
    const nove = [...unosSlika.files];
    const ispravne = nove.filter(f => DOZVOLJENI_TIPOVI.includes(f.type) && f.size <= MAX_VELICINA);
    const slobodno = MAX_SLIKA - postojece.length - odabrane.length;

    odabrane.push(...ispravne.slice(0, slobodno));
    unosSlika.value = ''; 

    if (ispravne.length < nove.length) {
        poruka.textContent = 'Neke datoteke su preskočene (dopušteni su JPG, PNG i WebP do 5 MB).';
    } else if (ispravne.length > slobodno) {
        poruka.textContent = `Oglas može imati najviše ${MAX_SLIKA} slika.`;
    }
    prikaziPregled();
});

async function pokreni() {
    let korisnik = null;
    try {
        const odgovor = await fetch('/api/ja');
        korisnik = (await odgovor.json()).korisnik;
    } catch (err) {
        console.error(err);
    }
    if (!korisnik) {
        window.location.href = 'prijava.html';
        return;
    }

    prikaziPregled();
    if (!idOglasa) return;

    prebaciUNacinUredivanja();
    try {
        const odgovor = await fetch(`/api/oglasi/${encodeURIComponent(idOglasa)}`);
        if (!odgovor.ok) {
            poruka.textContent = 'Oglas ne postoji.';
            gumbSpremi.disabled = true;
            return;
        }
        const oglas = await odgovor.json();

        if (oglas.korisnik_id !== korisnik.id) {
            poruka.textContent = 'Ovo nije tvoj oglas.';
            gumbSpremi.disabled = true;
            return;
        }

        for (const polje of ['marka', 'model', 'godina', 'cijena', 'kilometraza',
                             'snaga_kw', 'gorivo', 'mjenjac', 'pogon', 'opis']) {
            forma.elements[polje].value = oglas[polje] ?? '';
        }
        postojece = oglas.slike || [];
        prikaziPregled();
    } catch (err) {
        console.error(err);
        poruka.textContent = 'Greška pri učitavanju oglasa.';
    }
}

forma.addEventListener('submit', async event => {
    event.preventDefault();
    poruka.textContent = '';
    gumbSpremi.disabled = true;

    try {
        const podaci = Object.fromEntries(new FormData(forma));
        const odgovor = await fetch(idOglasa ? `/api/oglasi/${encodeURIComponent(idOglasa)}` : '/api/oglasi', {
            method: idOglasa ? 'PUT' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(podaci)
        });

        if (odgovor.status === 401) {
            window.location.href = 'prijava.html';
            return;
        }
        const rezultat = await odgovor.json();
        if (!odgovor.ok) {
            poruka.textContent = rezultat.greska || 'Došlo je do greške.';
            return;
        }

        if (!idOglasa) {
            idOglasa = String(rezultat.id);
            history.replaceState(null, '', `?id=${idOglasa}`);
            prebaciUNacinUredivanja();
        }

        if (odabrane.length > 0) {
            const podaciSlika = new FormData();
            odabrane.forEach(datoteka => podaciSlika.append('slike', datoteka));

            const odgovorSlike = await fetch(`/api/oglasi/${idOglasa}/slike`, {
                method: 'POST',
                body: podaciSlika // Content-Type postavlja preglednik
            });
            const rezultatSlike = await odgovorSlike.json();
            if (!odgovorSlike.ok) {
                poruka.textContent =
                    `Oglas je spremljen, ali slike nisu učitane: ${rezultatSlike.greska}`;
                return;
            }
        }

        window.location.href = 'moji-oglasi.html';
    } catch (err) {
        console.error(err);
        poruka.textContent = 'Greška u komunikaciji sa serverom.';
    } finally {
        gumbSpremi.disabled = false;
    }
});

pokreni();