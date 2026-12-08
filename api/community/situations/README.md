# Community situations

Work situations that ship with every Ingleis install. Each file is one template and shows up
in the app under **En el trabajo → De la comunidad**.

## Share yours

1. In the app, open **Practicar → En el trabajo**, write your situation and tap **Guardar**
   (or pick one Claude wrote for you), then **Compartir** → **Copiar**.
2. Anyone can paste that text in **Importar** on their own install.
3. To add it here for everyone, open a pull request with the file in this folder, or an issue
   with the text and we add it.

## Format

```json
{
  "ingleis": "ingleis.situation/1",
  "title": "Disagree in a meeting",
  "who_es": "Un colega · convencido de su idea",
  "minutes": 10,
  "scenario": "You are a colleague proposing a plan... The {role} thinks it has a problem...",
  "skills": ["register", "modals"]
}
```

- `scenario`: instructions for the voice partner, in English, 20 to 1200 characters. Write
  `{role}` where the learner's job goes so it fits any profession.
- `who_es`: who the partner is and how they act, in Spanish, short.
- `minutes`: 5 to 30. `skills`: optional keys from `api/app/skills.py`.
- File name: lowercase words with dashes, like `disagree-politely.json`.
- No real names, companies or private details.
