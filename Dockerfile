FROM python:3.13-alpine
WORKDIR /site
COPY app.py donnees.py historique.py jeu.py serveurs.py ./
COPY page ./page
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
EXPOSE 8080
CMD ["python", "app.py"]
