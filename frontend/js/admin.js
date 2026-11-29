function datum(v) {
    return v ? new Date(v).toLocaleString('hr-HR') : '–';
}

async function api(url, opcije) {
    const odgovor = await fetch(url, opcije);
    if (odgovor.status === 401 || odgovor.status === 403) {
        window.location.href = 'index.html';
        throw new Error('Nemaš ovlasti');
    }
    const podaci = await odgovor.json();
    if (!odgovor.ok) throw new Error(podaci.greska || 'Došlo je do greške.');
    return podaci;
}

function celija(red, tekst) {
    const td = red.insertCell();
    td.textContent = tekst;
    return td;
}

function gumb(tekst, razred, akcija) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `gumb-mali ${razred}`;
    b.textContent = tekst;
    b.addEventListener('click', akcija);
    return b;
}

function poruka(tbody, tekst, stupaca) {
    tbody.textContent = '';
    const td = tbody.insertRow().insertCell();
    td.colSpan = stupaca;
    td.textContent = tekst;
}

async function ucitajOglase(tbody, url, arhiva) {
    try {
        const oglasi = await api(url);
        if (oglasi.length === 0) {
            poruka(tbody, 'Nema oglasa.', 6);
            return;
        }

        const osvjezi = () => ucitajOglase(tbody, url, arhiva);
        const radnja = async (adresa, opcije, pitanje) => {
            if (!confirm(pitanje)) return;
            try {
                await api(adresa, opcije);
                await osvjezi();
            } catch (err) {
                alert(err.message);
            }
        };

        tbody.textContent = '';
        oglasi.forEach(o => {
            const red = tbody.insertRow();
            celija(red, o.id);
            celija(red, `${o.marka} ${o.model} (${o.godina}.)`);
            celija(red, Number(o.cijena).toLocaleString('hr-HR') + ' €');
            celija(red, `${o.ime} ${o.prezime} (${o.email})`);
            celija(red, datum(arhiva ? o.arhiviran_u : o.datum_objave));

            const akcije = red.insertCell();
            if (!arhiva) {
                akcije.append(gumb('Arhiviraj', 'opasno', () =>
                    radnja(`/api/admin/oglasi/${o.id}/arhiviraj`, { method: 'POST' },
                        `Arhivirati oglas ${o.marka} ${o.model}?`)));
            } else {
                akcije.append(
                    gumb('Vrati', '', () =>
                        radnja(`/api/admin/oglasi/${o.id}/vrati`, { method: 'POST' },
                            `Vratiti oglas ${o.marka} ${o.model}?`)),
                    gumb('Trajno obriši', 'opasno', () =>
                        radnja(`/api/admin/oglasi/${o.id}`, { method: 'DELETE' },
                            `TRAJNO obrisati oglas ${o.marka} ${o.model}? To se ne može poništiti.`))
                );
            }
        });
    } catch (err) {
        console.error(err);
        poruka(tbody, 'Došlo je do greške pri učitavanju.', 6);
    }
}

async function ucitajKorisnike(tbody) {
    try {
        const korisnici = await api('/api/admin/korisnici');
        tbody.textContent = '';
        korisnici.forEach(k => {
            const red = tbody.insertRow();
            celija(red, k.id);
            celija(red, `${k.ime} ${k.prezime}`);
            celija(red, k.email);
            celija(red, k.telefon || '–');
            celija(red, k.uloga);
            celija(red, k.broj_oglasa);
        });
    } catch (err) {
        console.error(err);
        poruka(tbody, 'Došlo je do greške pri učitavanju.', 6);
    }
}

const tAktivni = document.getElementById('admin-oglasi');
const tArhiva = document.getElementById('admin-arhiva');
const tKorisnici = document.getElementById('admin-korisnici');

if (tAktivni) ucitajOglase(tAktivni, '/api/admin/oglasi', false);
if (tArhiva) ucitajOglase(tArhiva, '/api/admin/arhiva', true);
if (tKorisnici) ucitajKorisnike(tKorisnici);