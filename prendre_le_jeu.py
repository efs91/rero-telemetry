"""Recopie ici, dans jeu/, les règles et les images des objets de Robot Combat (le dossier d'à côté). À lancer sur le PC quand le jeu
a de nouveaux objets, puis envoyer sur GitHub."""
import os, shutil

ICI = os.path.dirname(os.path.abspath(__file__))
JEU = os.path.join(ICI, '..', 'Robot Combat')

for de, vers, fin in (('rpg/regles.json', 'rpg/regles.json', ''), ('assets/rpg/objets', 'images/objets', '.png'), ('assets/rpg/competences', 'images/competences', '.png')):
    source, but = os.path.join(JEU, de), os.path.join(ICI, 'jeu', vers)
    os.makedirs(os.path.dirname(but), exist_ok=True)
    if not fin:
        shutil.copyfile(source, but)
        continue
    shutil.rmtree(but, ignore_errors=True)
    os.makedirs(but)
    for nom in os.listdir(source):
        if nom.endswith(fin):
            shutil.copyfile(os.path.join(source, nom), os.path.join(but, nom))
    print(vers, ':', len(os.listdir(but)), 'images')
