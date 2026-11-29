<script setup lang="ts">
// Page d'exemple des pièces jointes d'un formulaire : « quote » est déclaré dans cms.config.ts, avec deux champs f.file().
const form = useCmsForm('quote')
useHead({ title: 'Demande de devis — Cabinet Durand' })
const names = (files: File[] | undefined) => (files ?? []).map(file => file.name).join(', ')
</script>

<template>
  <main class="max-w-xl mx-auto p-6 space-y-6">
    <nav class="flex items-center gap-4 text-sm">
      <NuxtLink to="/" class="font-bold text-lg">Cabinet Durand</NuxtLink>
    </nav>
    <h1 class="text-3xl font-bold">Demander un devis</h1>

    <div v-if="form.sent.value" class="alert alert-success" role="status">Merci, votre demande est bien partie, avec ses pièces jointes.</div>

    <form v-else class="space-y-3" novalidate @submit.prevent="form.submit()">
      <fieldset class="fieldset">
        <legend class="fieldset-legend">Nom</legend>
        <input v-model="form.values.name" name="name" class="input w-full" :class="{ 'input-error': form.errors.value.name }">
        <p v-if="form.errors.value.name" class="label text-error">{{ form.errors.value.name }}</p>
      </fieldset>
      <fieldset class="fieldset">
        <legend class="fieldset-legend">E-mail</legend>
        <input v-model="form.values.email" name="email" type="email" class="input w-full" :class="{ 'input-error': form.errors.value.email }">
        <p v-if="form.errors.value.email" class="label text-error">{{ form.errors.value.email }}</p>
      </fieldset>
      <fieldset class="fieldset">
        <legend class="fieldset-legend">Téléphone (facultatif)</legend>
        <input v-model="form.values.phone" name="phone" type="tel" class="input w-full">
      </fieldset>
      <fieldset class="fieldset">
        <legend class="fieldset-legend">Votre projet</legend>
        <textarea v-model="form.values.details" name="details" rows="4" class="textarea w-full" :class="{ 'textarea-error': form.errors.value.details }" />
        <p v-if="form.errors.value.details" class="label text-error">{{ form.errors.value.details }}</p>
      </fieldset>
      <!-- Pièces jointes : un champ de fichier ne se lie pas par v-model, `attach` range les fichiers choisis dans le formulaire. -->
      <fieldset class="fieldset">
        <legend class="fieldset-legend">Photos (3 au plus, 2 Mo chacune)</legend>
        <input name="photos" type="file" multiple accept="image/*" class="file-input w-full" @change="form.attach('photos', $event)">
        <p v-if="names(form.values.photos)" class="label" data-chosen-photos>{{ names(form.values.photos) }}</p>
        <p v-if="form.errors.value.photos" class="label text-error whitespace-normal" data-error-photos>{{ form.errors.value.photos }}</p>
      </fieldset>
      <fieldset class="fieldset">
        <legend class="fieldset-legend">Plan ou document (PDF)</legend>
        <input name="plan" type="file" accept="application/pdf" class="file-input w-full" @change="form.attach('plan', $event)">
        <p v-if="form.errors.value.plan" class="label text-error whitespace-normal" data-error-plan>{{ form.errors.value.plan }}</p>
      </fieldset>
      <!-- Champ piège : invisible pour une personne, rempli seulement par les robots. -->
      <input v-model="form.trap.value" name="website" class="hidden" tabindex="-1" autocomplete="off" aria-hidden="true">

      <p v-if="form.error.value" class="text-sm text-error" role="alert">{{ form.error.value }}</p>
      <button class="btn btn-primary" :disabled="form.pending.value">{{ form.pending.value ? 'Envoi…' : 'Envoyer la demande' }}</button>
    </form>
  </main>
</template>
