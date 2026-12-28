<script setup lang="ts">
// Langue annoncée par les pages qui n'ont pas de contenu publié ; `useCmsSeo` la remplace par celle du contenu.
useHead({ htmlAttrs: { lang: useRuntimeConfig().public.cmsSeo.defaultLocale } })
</script>

<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
