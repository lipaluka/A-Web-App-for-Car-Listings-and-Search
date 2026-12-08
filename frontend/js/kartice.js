// ---------- Spremanje oglasa ----------
async function dohvatiSpremljene() {
    try {
        const odgovor = await fetch('/api/spremljeni/ids');
        if (!odgovor.ok) return new Set(); // nije prijavljen
        return new Set(await odgovor.json());
    } catch (err) {
        console.error(err);
        return new Set();
    }
}

function postaviStanjeGumba(gumb, spremljen) {
    gumb.dataset.spremljen = spremljen ? '1' : '0';
    gumb.textContent = spremljen ? '♥ Spremljeno' : '♡ Spremi';
    gumb.setAttribute('aria-pressed', String(spremljen));
}

async function prebaciSpremanje(gumb) {
    const jeSpremljen = gumb.dataset.spremljen === '1';
    try {
        const odgovor = await fetch(`/api/spremljeni/${gumb.dataset.id}`, {
            method: jeSpremljen ? 'DELETE' : 'POST'
        });
        if (odgovor.status === 401) {
            window.location.href = 'prijava.html';
            return;
        }
        if (!odgovor.ok) throw new Error('Spremanje nije uspjelo');

        postaviStanjeGumba(gumb, !jeSpremljen);
        // Stranica "Spremljeni" sluša ovaj događaj da makne uklonjenu karticu
        gumb.dispatchEvent(new CustomEvent('spremanje', {
            bubbles: true,
            detail: { id: Number(gumb.dataset.id), spremljen: !jeSpremljen }
        }));
    } catch (err) {
        console.error(err);
        alert('Radnja nije uspjela. Pokušaj ponovno.');
    }
}

function napraviGumbSpremi(oglasId) {
    const gumb = document.createElement('button');
    gumb.type = 'button';
    gumb.className = 'gumb-spremi';
    gumb.dataset.id = oglasId;
    postaviStanjeGumba(gumb, false);
    gumb.addEventListener('click', () => prebaciSpremanje(gumb));
    return gumb;
}

// ---------- Prikaz kartica ----------
// akcije: funkcija koja vraća dodatni element za karticu (npr. gumb "Uredi")
// mozeSpremiti: false sakriva gumb "Spremi" (npr. na stranici "Moji oglasi")
function prikaziOglase(oglasi, kontejner, akcije, mozeSpremiti = true) {
    if (oglasi.length === 0) {
        kontejner.textContent = 'Nema oglasa koji odgovaraju pretrazi.';
        return;
    }

    kontejner.innerHTML = '';
    oglasi.forEach(oglas => {
        const kartica = document.createElement('article');
        kartica.className = 'kartica';

        let slika;
        if (oglas.naslovna_slika) {
            slika = document.createElement('img');
            slika.src = `/uploads/${encodeURIComponent(oglas.naslovna_slika)}`;
            slika.alt = `${oglas.marka} ${oglas.model}`;
            slika.loading = 'lazy';
        } else {
            slika = document.createElement('div');
            slika.className = 'nema-slike';
            slika.textContent = 'Nema slike';
        }

        const info = document.createElement('div');
        info.className = 'kartica-info';

        const naslov = document.createElement('h3');
        naslov.textContent = `${oglas.marka} ${oglas.model}`;

        const cijena = document.createElement('p');
        cijena.className = 'cijena';
        cijena.textContent = Number(oglas.cijena).toLocaleString('hr-HR') + ' €';

        const detalji = document.createElement('p');
        detalji.textContent =
            `${oglas.godina}. · ${Number(oglas.kilometraza).toLocaleString('hr-HR')} km · ${oglas.gorivo}`;

        const poveznica = document.createElement('a');
        poveznica.href = `detalji.html?id=${oglas.id}`;
        poveznica.className = 'gumb';
        poveznica.textContent = 'Detalji';

        info.append(naslov, cijena, detalji, poveznica);
        if (mozeSpremiti) info.append(napraviGumbSpremi(oglas.id));
        if (akcije) info.append(akcije(oglas));

        kartica.append(slika, info);
        kontejner.append(kartica);
    });

    // Jednim upitom označi koji su oglasi već spremljeni
    if (mozeSpremiti) {
        dohvatiSpremljene().then(spremljeni => {
            kontejner.querySelectorAll('.gumb-spremi').forEach(gumb => {
                postaviStanjeGumba(gumb, spremljeni.has(Number(gumb.dataset.id)));
            });
        });
    }
}