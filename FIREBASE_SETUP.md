# Configuração do Firebase (Login com Google, Sincronização e Sugestões)

O site já está preparado para funcionar com **Firebase Auth (Google)** e **Cloud Firestore**.
Enquanto as chaves não forem preenchidas, tudo continua funcionando normalmente salvando no navegador (`localStorage`).

## Passo a passo

1. **Criar o projeto no Firebase**
   - Acesse [console.firebase.google.com](https://console.firebase.google.com/) e clique em **Adicionar projeto**.
   - Dê um nome (ex.: `jlpt-n5-simulado`) e conclua a criação.

2. **Registrar o app Web**
   - No painel do projeto, clique no ícone **Web (`</>`)**.
   - Dê um apelido (ex.: `jlpt-study`) e clique em **Registrar app**.
   - Copie o objeto `firebaseConfig` exibido na tela.

3. **Colar as chaves no projeto**
   - Abra o arquivo `js/firebase-config.js` e preencha `window.FIREBASE_CONFIG` com os valores copiados (`apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, `appId`).

4. **Ativar Login com Google**
   - No menu lateral do Firebase, vá em **Build → Authentication** (Autenticação) e clique em **Começar**.
   - Na aba **Sign-in method**, clique em **Google**, ative a chave, informe um e-mail de suporte e salve.
   - Na aba **Settings → Authorized domains** (Domínios autorizados), verifique se `localhost` está na lista e adicione o seu domínio do GitHub Pages (ex.: `seu-usuario.github.io`).

5. **Criar o banco Cloud Firestore**
   - No menu lateral, vá em **Build → Firestore Database** e clique em **Criar banco de dados**.
   - Escolha a localização mais próxima (ex.: `southamerica-east1` ou `us-central1`) e inicie em **Modo de produção**.

6. **Aplicar as regras de segurança**
   - No Firestore, abra a aba **Regras (Rules)**.
   - Copie todo o conteúdo do arquivo `firestore.rules` deste repositório, cole lá e clique em **Publicar**.

7. **Atualizar o Service Worker (PWA)**
   - Sempre que editar `js/firebase-config.js`, rode na pasta do projeto:
     ```bash
     python build-sw.py
     ```
   - Isso garante que o app instalado receba a configuração atualizada.
