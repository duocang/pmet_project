#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include "pmet-index-PromoterLength.h"

static int comparePromotersByName(const void* lhs, const void* rhs) {
  const Promoter* a = (const Promoter*)lhs;
  const Promoter* b = (const Promoter*)rhs;
  return strcmp(a->promoterName, b->promoterName);
}

void initPromoterList(PromoterList* list) {
  if (list == NULL) {
    fprintf(stderr, "Error: The provided PromoterList pointer is NULL. Cannot initialize.\n");
    exit(EXIT_FAILURE);
  }

  list->items = NULL;
  list->size = 0;
  list->capacity = 0;
}

size_t findPromoterLength(PromoterList* list, const char* promoterName) {
  if (!list) {
    fprintf(stderr, "Error: The provided PromoterList pointer is NULL. Cannot perform the search.\n");
    return -1;
  }

  if (!promoterName) {
    fprintf(stderr, "Error: The provided promoter name is NULL. Cannot perform the search.\n");
    return -1;
  }

  size_t left = 0;
  size_t right = list->size;

  while (left < right) {
    size_t mid = left + (right - left) / 2;
    int cmp = strcmp(list->items[mid].promoterName, promoterName);
    if (cmp == 0) {
      return (size_t)list->items[mid].length;
    }
    if (cmp < 0) {
      left = mid + 1;
    } else {
      right = mid;
    }
  }
  return -1; // Not found
}

void deletePromoterLenListContents(PromoterList* list) {
  if (!list) {
    fprintf(stderr, "Warning: Attempted to free a NULL PromoterList. Operation skipped.\n");
    return;
  }
  // Start timing
  clock_t start_time = clock();
  size_t i;
  for (i = 0; i < list->size; i++) {
    if (list->items[i].promoterName) {
      new_free(list->items[i].promoterName);
    }
  }
  new_free(list->items);
  list->items = NULL;
  list->size = 0;
  list->capacity = 0;

  // Stop timing
  clock_t end_time = clock();

#ifdef DEBUG
  // Calculate and print the elapsed time.
  double time_taken = ((double)end_time - start_time) / CLOCKS_PER_SEC; // in seconds
  printf("deletePromoterLenListContents took %f seconds to execute.\n", time_taken);
#endif
}

void deletePromoterLenList(PromoterList* list) {
  if (!list) {
    fprintf(stderr, "Warning: Attempted to free a NULL PromoterList. Operation skipped.\n");
    return;
  }

  deletePromoterLenListContents(list);

  new_free(list);
}

void insertPromoter(PromoterList* list, const char* promoterName, int length) {
  if (!list) {
    fprintf(stderr, "Error: The provided PromoterList pointer is NULL. Cannot insert.\n");
    exit(EXIT_FAILURE);
  }

  if (!promoterName) {
    fprintf(stderr, "Error: The provided promoter name is NULL. Cannot insert.\n");
    exit(EXIT_FAILURE);
  }

  if (list->size == list->capacity) {
    size_t new_capacity = (list->capacity == 0) ? 1024 : list->capacity * 2;
    Promoter* new_items = (Promoter*)new_realloc(list->items, new_capacity * sizeof(Promoter));
    if (!new_items) {
      perror("Failed to allocate memory for promoter list");
      exit(EXIT_FAILURE);
    }
    list->items = new_items;
    list->capacity = new_capacity;
  }

  list->items[list->size].promoterName = new_strdup(promoterName);
  if (!list->items[list->size].promoterName) {
    perror("Failed to allocate memory for promoter name");
    exit(EXIT_FAILURE);
  }

  list->items[list->size].length = length;
  list->size++;
}

size_t readPromoterLengthFile(PromoterList* list, const char* filename) {
  if (list == NULL) {
    fprintf(stderr, "Error: The provided PromoterList pointer is NULL. Cannot initialize.\n");
    exit(EXIT_FAILURE);
  }
  initPromoterList(list);

  FILE* file = fopen(filename, "r");
  if (!file) {
    fprintf(stderr, "Error: Cannot open promoter lengths file %s\n", filename);
    exit(EXIT_FAILURE);
  }

  char* line = NULL;
  size_t capacity = 0;
  size_t lineCount = 0;
  while (getline(&line, &capacity, file) != -1) {
    char* save = NULL;
    char* name = strtok_r(line, " \t\r\n", &save);
    if (!name)
      continue; // blank line
    char* value = strtok_r(NULL, " \t\r\n", &save);
    char* end = NULL;
    long length = value ? strtol(value, &end, 10) : 0;
    if (!value || *end != '\0' || length <= 0 || length > INT_MAX) {
      fprintf(stderr, "Error: Bad promoter length for %s in %s\n", name, filename);
      exit(EXIT_FAILURE);
    }
    insertPromoter(list, name, (int)length);
    lineCount++;
  }
  free(line);

  if (list->size > 1) {
    qsort(list->items, list->size, sizeof(Promoter), comparePromotersByName);
    for (size_t i = 1; i < list->size; i++) {
      if (strcmp(list->items[i - 1].promoterName, list->items[i].promoterName) == 0) {
        fprintf(stderr, "Error: Duplicate promoter length entry: %s\n", list->items[i].promoterName);
        exit(EXIT_FAILURE);
      }
    }
  }

  if (fclose(file) != 0) {
    perror("Failed to close the file");
  }

  return lineCount; // Return the number of entries read
}
