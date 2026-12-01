<p align="center">
  <img src="docs/img/icon.png" width="96" alt="YouCine Save">
</p>

<h1 align="center">YouCine Save</h1>

<p align="center">
  <b>Continue de onde parou no YouCine pelo navegador.</b><br>
  Extensão para <b>Chrome</b> e <b>Firefox</b> que salva sozinha a série, a temporada, o episódio e o minuto que você estava assistindo, e volta para lá com um clique.
</p>

<p align="center">
  <a href="../../releases/latest/download/youcine-save-chrome.zip"><b>⬇ Baixar para Chrome</b></a> ·
  <a href="../../releases/latest/download/youcine-save-firefox.zip"><b>⬇ Baixar para Firefox</b></a> ·
  <a href="#-como-instalar">Como instalar</a> ·
  <a href="#english">English</a>
</p>

---

<img src="docs/img/youcine.png" width="40" align="left" alt="YouCine">

**Funciona só no YouCine, na versão web.** Você precisa ser **assinante do YouCine** e estar logado na sua conta.
Esta é uma extensão independente, feita por fã. **Não é oficial e não tem ligação com o YouCine.**

<br clear="left">

## 🤔 Para que serve

O app do YouCine lembra onde você parou. O **site** não lembra: você fecha a aba e perde tudo. Precisa achar a série de novo, lembrar a temporada, o episódio e procurar o minuto na barra.

A **YouCine Save** resolve isso:

| Sem a extensão | Com a extensão |
|---|---|
| "Em que episódio eu estava mesmo?" | A lista mostra **Temporada 2 · Episódio 5** |
| Arrastar a barra procurando o minuto | Volta direto para **23:14** |
| Clicar na série, no episódio, no play, na tela cheia... | **Um clique**: abre, escolhe o episódio, dá play e entra em tela cheia |
| A legenda liga sozinha toda vez | Desliga sozinha (se você quiser) |

## 📸 Como fica

<table>
<tr>
<td width="50%" valign="top">

**Sua lista "continuar assistindo"**<br>
Clique no ícone da extensão. A série mais recente aparece em destaque, com o banner, a temporada, o episódio e uma barra do quanto você já assistiu.

</td>
<td width="50%"><img src="docs/img/popup.png" alt="Lista de séries e filmes salvos, com temporada, episódio e minuto"></td>
</tr>
<tr>
<td valign="top">

**Salva sozinha**<br>
Ficou 20 segundos olhando a página de uma série ou filme? Ela entra na lista. Enquanto o vídeo toca, o minuto é salvo a cada 15 segundos.

</td>
<td><img src="docs/img/saved.png" alt="Aviso Series saved no canto da página"></td>
</tr>
<tr>
<td valign="top">

**Um clique para continuar**<br>
Clique no título na lista. Não precisa fazer nada: a página abre, o episódio certo é escolhido e o vídeo começa.

</td>
<td><img src="docs/img/starting.png" alt="Aviso Sit back, starting by itself, enquanto o vídeo abre"></td>
</tr>
<tr>
<td valign="top">

**Já no minuto certo e em tela cheia**<br>
O vídeo volta 3 segundos antes de onde você parou, para não perder a fala. `Esc` sai da tela cheia.

</td>
<td><img src="docs/img/resumed-fullscreen.png" alt="Vídeo em tela cheia com o aviso Resumed from 23:14"></td>
</tr>
<tr>
<td valign="top">

**Se o navegador bloquear o play automático**<br>
Aparece um botão no meio do vídeo. Um clique e ele toca do ponto salvo. Para nunca mais aparecer, veja [Play automático](#-play-automático).

</td>
<td><img src="docs/img/resume-button.png" alt="Botão Resume E5 at 23:14 no meio do vídeo"></td>
</tr>
</table>

> As imagens usam títulos e capas fictícios só para demonstração.

## ✨ O que ela faz

- **Salva séries, animes e filmes** que você realmente abriu. Banners da página inicial e recomendações são ignorados.
- **Temporada, episódio e minuto** de cada título.
- **Continuar com um clique**: escolhe o episódio, dá play, pula para o minuto e coloca em tela cheia.
- **Episódio terminou?** Na próxima vez ela já vai para o episódio seguinte.
- **Editar na mão**: no ✎ você muda a temporada e o episódio, se quiser.
- **Desligar legenda automaticamente**: botão **CC** no canto do menu. Riscado = legenda desligada sozinha. Branco = legenda liberada. A escolha fica salva.
- **Cursor some** na tela cheia quando você não mexe o mouse.
- **Remover** um título com o ×.
- Várias abas abertas ao mesmo tempo não se misturam.

## 📥 Como instalar

Baixe o arquivo do seu navegador na [página de downloads](../../releases/latest) e siga os passos.

### Chrome (também Edge, Brave e Opera)

1. Baixe **`youcine-save-chrome.zip`** e **extraia** (botão direito → Extrair tudo).
2. Abra `chrome://extensions` (no Edge: `edge://extensions`).
3. Ligue o **Modo do desenvolvedor**, no canto superior direito.
4. Clique em **Carregar sem compactação** e escolha a pasta que você extraiu.
5. Fixe o ícone na barra: clique na peça de quebra-cabeça 🧩 → 📌 ao lado de *YouCine Save*.

A extensão fica instalada mesmo depois de fechar o navegador. **Não apague a pasta extraída.**

### Firefox

1. Baixe **`youcine-save-firefox.zip`** (não precisa extrair).
2. Abra `about:debugging#/runtime/this-firefox`.
3. Clique em **Carregar extensão temporária...** e escolha o arquivo `.zip`.
4. Fixe o ícone na barra: menu de extensões 🧩 → ⚙ → *Fixar na barra*.

⚠️ No Firefox, extensões instaladas assim **somem quando você fecha o navegador**. Seus dados ficam guardados: é só carregar de novo do mesmo jeito. Isso acontece porque a extensão ainda não está publicada na loja da Mozilla.

### Depois de instalar

Abra o YouCine e dê **F5** nas abas que já estavam abertas.

## ▶ Play automático

Os navegadores bloqueiam vídeos com som que começam sozinhos. Para o "continuar" ser 100% automático, libere só para o YouCine:

- **Firefox:** no site do YouCine, clique no 🔒 à esquerda do endereço → **Reprodução automática** → **Permitir áudio e vídeo**.
  O menu da extensão mostra 🟢 *Autoplay on* quando está liberado.
- **Chrome:** não tem essa opção. O Chrome costuma liberar sozinho nos sites que você usa bastante. Se bloquear, aparece o botão **▶ Resume**: um clique e pronto.

## 🔒 Privacidade

- Tudo fica **salvo só no seu navegador**. Nada é enviado para nenhum servidor, nem para o autor.
- Sem anúncios, sem rastreamento, sem conta.
- O navegador avisa que a extensão pode "ler dados em todos os sites". Isso é necessário para ela funcionar no domínio do YouCine, mas ela só faz alguma coisa em páginas de títulos do YouCine. O código é aberto: está tudo em [`extensao/`](extensao).

## ❓ Perguntas comuns

**Não apareceu nada na lista.**
Ela só salva depois de **20 segundos seguidos** com a página do título na tela, ou assim que o vídeo começa a tocar. Se a aba já estava aberta antes de instalar, dê F5.

**Salvou o episódio errado.**
Clique no ✎ e ajuste. Quando você assistir de novo, ela atualiza sozinha.

**Funciona no celular?**
Não. É para o navegador do computador. No celular, o app do YouCine já salva o progresso.

**Funciona em outros sites?**
Não. Ela foi feita para a estrutura das páginas do YouCine.

## 🛠 Para desenvolvedores

```
extensao/                 código da extensão (o mesmo para os dois navegadores)
  manifest.json           Firefox (Manifest V2)
  manifest.chrome.json    Chrome (Manifest V3)
  content.js              detecção, salvamento, retomar, tela cheia, legenda
  background.js           tela cheia da janela
  popup/                  menu da extensão
teste/serie-teste.html    página de teste que imita a página de uma série
build.mjs                 gera dist/chrome e dist/firefox (+ .zip)
```

```bash
node build.mjs
```

Para testar sem ter que gerar os pacotes, o Firefox carrega direto o `extensao/manifest.json`.

---

## English

**YouCine Save** is a Chrome/Firefox extension for the **YouCine web player** (subscribers only; unofficial, not affiliated with YouCine).
It remembers the series, season, episode and minute you were watching and resumes it in one click: it opens the page, picks the episode, presses play, jumps to the saved time and goes fullscreen. It can also turn subtitles off automatically. Everything is stored locally in your browser.

Install: download the zip for your browser from [Releases](../../releases/latest).
Chrome: extract → `chrome://extensions` → Developer mode → *Load unpacked*.
Firefox: `about:debugging` → *Load Temporary Add-on* → pick the zip.

---

<sub>Palavras-chave: YouCine continuar de onde parou · salvar progresso YouCine · histórico YouCine web · continuar assistindo · extensão YouCine Chrome · extensão YouCine Firefox · lembrar episódio · retomar vídeo · desativar legenda automática YouCine.</sub>
